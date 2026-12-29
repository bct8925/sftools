/**
 * Live extension tests: how requests are routed while a page opens (SFTOOLS_LIVE=1)
 *
 * Each test stops the service worker first, so the page that opens has to start it, and the
 * proxy connects while the page already wants to send requests (#151, #169, #171).
 *
 * Test IDs: X-L-006 .. X-L-010
 * - X-L-006: The app sends its session check and a query through the real proxy
 * - X-L-007: The record viewer loads a record through the real proxy
 * - X-L-008: A proxy that never answers delays requests by 2 seconds, then they go directly
 * - X-L-009: Without an installed proxy, requests go directly at once
 * - X-L-010: A request held while the user switches orgs keeps the connection it was made for
 *
 * Changes in the org: none (read-only).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getExtensionContext, createPageObjects, openApp, openRecord } from '../test-utils';
import { installNativeHost, type NativeHost } from './native-host';
import { getStorage, recordDirectRequests, setStorage, stopServiceWorker } from './live-utils';

const SOQL = 'SELECT Id, Name FROM Organization';

/** Turn the proxy on with the given host installed, and leave the service worker stopped */
async function setupColdStart(host: NativeHost): Promise<void> {
    const { userDataDir, extensionId } = getExtensionContext();
    installNativeHost(userDataDir, extensionId, host);
    await setStorage({ proxyEnabled: true });
    await stopServiceWorker();
}

async function runQuery(): Promise<string> {
    const { page } = getExtensionContext();
    const { queryTab } = createPageObjects(page);
    await queryTab.navigateTo();
    await queryTab.executeQuery(SOQL);
    const status = await queryTab.getStatus();
    expect(status.type, status.text).toBe('success');
    return (await page.locator('[data-testid="query-results"] table').textContent()) ?? '';
}

async function isProxyConnected(): Promise<boolean> {
    const { page } = getExtensionContext();
    return page.evaluate(
        async () => (await chrome.runtime.sendMessage({ type: 'getProxyInfo' })).connected
    );
}

describe('Extension live mode: requests while a page opens (X-L-006..010)', () => {
    let direct: ReturnType<typeof recordDirectRequests>;
    let connections: Record<string, unknown>[];

    beforeEach(async () => {
        connections = (await getStorage<Record<string, unknown>[]>('connections'))!;
        direct = recordDirectRequests();
    });

    afterEach(async () => {
        direct.stop();
        await setStorage({ proxyEnabled: false, connections });
    });

    it('X-L-006: the app uses the real proxy from its first request', async () => {
        // Setup
        const { page, liveOrgs } = getExtensionContext();
        await setupColdStart('real');

        // Test
        await openApp();
        const connected = await isProxyConnected();
        const results = await runQuery();

        // Asserts
        expect(connected).toBe(true);
        expect(results).toContain(liveOrgs!.primary.orgId.substring(0, 15));
        expect(direct.requests).toEqual([]);
        expect(await page.getByText('CORS Configuration Required').isVisible()).toBe(false);
    });

    it('X-L-007: the record viewer uses the real proxy from its first request', async () => {
        // Setup
        const { page, salesforce } = getExtensionContext();
        const { recordPage } = createPageObjects(page);
        const [user] = await salesforce.query<{ Id: string; Username: string }>(
            'SELECT Id, Username FROM User WHERE IsActive = true LIMIT 1'
        );
        await setupColdStart('real');

        // Test
        await openRecord('User', user.Id);
        await recordPage.waitForLoad();

        // Asserts
        expect(await recordPage.getFieldValue('Username')).toBe(user.Username);
        expect(direct.requests).toEqual([]);
    });

    it('X-L-008: a proxy that never answers holds requests for 2 seconds only', async () => {
        // Setup
        const { liveOrgs } = getExtensionContext();
        await setupColdStart('silent');

        // Test
        const openedAt = Date.now();
        await openApp();
        await expect.poll(() => direct.requests.length, { timeout: 10000 }).toBeGreaterThan(0);
        const heldFor = direct.requests[0].sentAt - openedAt;
        const results = await runQuery();

        // Asserts
        expect(heldFor).toBeGreaterThan(1900);
        expect(heldFor).toBeLessThan(4000);
        expect(results).toContain(liveOrgs!.primary.orgId.substring(0, 15));
    });

    it('X-L-009: without an installed proxy, requests go directly at once', async () => {
        // Setup
        const { liveOrgs } = getExtensionContext();
        await setupColdStart('missing');

        // Test
        const openedAt = Date.now();
        await openApp();
        await expect.poll(() => direct.requests.length, { timeout: 10000 }).toBeGreaterThan(0);
        const heldFor = direct.requests[0].sentAt - openedAt;
        const results = await runQuery();

        // Asserts
        expect(heldFor).toBeLessThan(1900);
        expect(results).toContain(liveOrgs!.primary.orgId.substring(0, 15));
    });

    it('X-L-010: a held request keeps its connection when the user switches orgs', async () => {
        // Setup: the active connection has an expired session, the other one works
        const { page } = getExtensionContext();
        const [working] = connections;
        const expired = {
            ...working,
            id: 'live-expired',
            label: 'expired-org',
            accessToken: '00Dexpired!session',
            lastUsedAt: Date.now() + 1000,
        };
        await setStorage({ connections: [expired, working] });
        await setupColdStart('silent');

        // Test: switch orgs while the session check still waits for the proxy status
        await openApp();
        await page.locator('[data-testid="connection-selector-btn"]').click();
        await page
            .locator('[data-testid="connection-dropdown"]')
            .getByRole('button', { name: working.label as string, exact: true })
            .click();
        const sentBeforeSwitch = direct.requests.length;

        // Asserts: the expired org is the one reported, not the org switched to
        expect(sentBeforeSwitch).toBe(0);
        const dialog = page.getByText(/The session for .* has expired/);
        await dialog.waitFor({ state: 'visible', timeout: 15000 });
        expect(await dialog.textContent()).toContain('expired-org');
    });
});
