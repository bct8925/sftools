/**
 * Live extension tests: losing a Connection while a page uses it (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-025 .. X-L-027
 * - X-L-025: A page whose Connection is removed in another window stays disconnected until the user picks an org
 * - X-L-026: The Record Viewer never saves to the other org after its Connection is removed
 * - X-L-027: A refresh token that Salesforce refuses brings up the sign-in prompt, and no Connection is lost
 *
 * Needs both orgs. Changes in the primary org: 1 Account named "sftools live <timestamp>" per
 * Record Viewer test, deleted in afterEach. Connections are removed only from the test's own profile.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Page, Request } from 'playwright';
import {
    getExtensionContext,
    createPageObjects,
    extensionUrl,
    openApp,
    openRecord,
} from '../test-utils';
import type { LiveOrg } from '../live-org';
import { deleteAccounts, getAccountIds } from '../../shared/live-org-api';
import { getStorage, recordDirectRequests, setStorage } from './live-utils';

interface StoredConnection {
    id: string;
    label: string;
}

const SIGN_IN_PROMPT = 'Authorization Lost';

describe('Extension live mode: losing a Connection (X-L-025..027)', () => {
    let primary: LiveOrg;
    let second: LiveOrg;
    let direct: ReturnType<typeof recordDirectRequests>;
    let connections: StoredConnection[];
    let accountName: string;
    let writes: string[];
    let otherWindow: Page | null;

    const onRequest = (request: Request) => {
        if (request.method() === 'PATCH') writes.push(new URL(request.url()).origin);
    };

    beforeEach(async ({ skip }) => {
        const { context, liveOrgs } = getExtensionContext();
        if (!liveOrgs?.second) skip('Second org not logged in (SFTOOLS_LIVE_ORG_2)');
        primary = liveOrgs!.primary;
        second = liveOrgs!.second!;
        accountName = `sftools live ${Date.now()}`;
        connections = (await getStorage<StoredConnection[]>('connections'))!;
        otherWindow = null;
        writes = [];
        context.on('request', onRequest);
        direct = recordDirectRequests();
    });

    afterEach(async () => {
        direct.stop();
        getExtensionContext().context.off('request', onRequest);
        await otherWindow?.close();
        await setStorage({ connections });
        await deleteAccounts(primary, accountName);
    });

    const picker = (page: Page) => page.getByTestId('connection-selector-btn');
    const savedLabels = async () =>
        (await getStorage<StoredConnection[]>('connections'))!.map(({ label }) => label);

    /** Delete the primary org's Connection in Settings, in a window of its own */
    async function removePrimaryInOtherWindow(): Promise<void> {
        otherWindow = await getExtensionContext().context.newPage();
        otherWindow.on('dialog', dialog => void dialog.accept());
        await otherWindow.goto(extensionUrl('dist/pages/app/app.html?feature=settings'));
        // Connections are listed in the order they are saved: the primary org is first
        await otherWindow.getByTitle('Delete').first().click();
        await expect.poll(savedLabels).toEqual([second.label]);
        await getExtensionContext().page.bringToFront();
    }

    it('X-L-025: stays disconnected until the user picks an org', async () => {
        // Setup
        const { page } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        await openApp();
        await expect.poll(() => picker(page).innerText()).toBe(primary.label);

        // Test
        await removePrimaryInOtherWindow();

        // Asserts
        await expect.poll(() => picker(page).innerText()).toBe('Pick a connection');
        const notice = page.getByText(`${primary.label} was removed. Pick a connection.`);
        await notice.waitFor({ timeout: 5000 });
        expect(await page.getByText(SIGN_IN_PROMPT).count()).toBe(0);
        const isSecondUsed = direct.requests.some(({ url }) => url.startsWith(second.instanceUrl));
        expect(isSecondUsed).toBe(false);

        // Test
        await page.getByRole('button', { name: 'OK', exact: true }).click();
        await picker(page).click();
        await page.getByTestId('connection-dropdown').getByText(second.label).click();
        await queryTab.navigateTo();
        await queryTab.executeQuery('SELECT Id, Name FROM Organization');

        // Asserts
        const rows = await page.locator('[data-testid="query-results"] table tbody').textContent();
        expect(rows).toContain(second.orgId.substring(0, 15));
    });

    it('X-L-026: keeps a Record Viewer save away from the other org', async () => {
        // Setup
        const { page, salesforce } = getExtensionContext();
        const { recordPage } = createPageObjects(page);
        page.on('dialog', dialog => void dialog.accept());
        const recordId = await salesforce.createAccount(accountName);
        await openRecord('Account', recordId);
        await recordPage.waitForLoad();
        await recordPage.setFieldValue('Name', `${accountName} edited`);

        // Test: try to save anyway if the page still allows it
        await removePrimaryInOtherWindow();
        await page.waitForTimeout(1000);
        if (await recordPage.saveBtn.isEnabled()) {
            await recordPage.saveBtn.click();
            await page.waitForTimeout(3000);
        }

        // Asserts
        expect(writes).toEqual([]);
        expect(await recordPage.saveBtn.isEnabled()).toBe(false);
        await page.getByText('The connection for this record was removed').waitFor();
        expect(await recordPage.getFieldValue('Name')).toBe(`${accountName} edited`);
        expect(await getAccountIds(primary, `${accountName} edited`)).toEqual([]);
        expect(await getAccountIds(second, accountName)).toEqual([]);
    });

    it('X-L-027: keeps the Connections and asks to sign in when the refresh fails', async () => {
        // Setup: neither token is real, so no login can be affected
        const { page, context, salesforce } = getExtensionContext();
        const recordId = await salesforce.createAccount(accountName);
        const refreshes: number[] = [];
        context.on('response', response => {
            if (response.url().endsWith('/services/oauth2/token'))
                refreshes.push(response.status());
        });
        await setStorage({
            connections: connections.map((connection, index) =>
                index === 0
                    ? { ...connection, accessToken: 'made-up', refreshToken: 'made-up' }
                    : connection
            ),
        });

        // Test
        await openRecord('Account', recordId);

        // Asserts
        await page.getByText(SIGN_IN_PROMPT).waitFor({ timeout: 20000 });
        expect(await page.getByRole('button', { name: 'Re-authorize' }).isEnabled()).toBe(true);
        expect(refreshes).toContain(400);
        expect(await savedLabels()).toEqual([primary.label, second.label]);
        expect(direct.requests.some(({ url }) => url.startsWith(second.instanceUrl))).toBe(false);
    });
});
