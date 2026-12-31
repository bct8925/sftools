/**
 * Live extension tests: saving edited rows in Query (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-035 .. X-L-036
 * - X-L-035: Salesforce rejects one of two rows: only that row stays unsaved and is sent again
 * - X-L-036: Edits made while a save is running stay unsaved, and the next save sends them
 *
 * Changes in the primary org: 2 Accounts per test named "sftools live <timestamp> ...", deleted in
 * afterEach. X-L-036 delays its save requests with a route, then lets them reach Salesforce.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Route } from 'playwright';
import { getExtensionContext, createPageObjects, openApp } from '../test-utils';
import { deleteAccounts } from '../../shared/live-org-api';
import { recordDirectRequests } from './live-utils';

const OLD_PHONE = '555-0100';

describe('Extension live mode: saving rows in Query (X-L-035..036)', () => {
    let accountName: string;
    let firstId: string;
    let secondId: string;
    let messages: string[];

    beforeEach(async () => {
        const { page, salesforce } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        accountName = `sftools live ${Date.now()}`;
        firstId = await salesforce.createAccount(`${accountName} A`, { Phone: OLD_PHONE });
        secondId = await salesforce.createAccount(`${accountName} B`, { Phone: OLD_PHONE });
        messages = [];
        page.on('dialog', dialog => {
            messages.push(dialog.message());
            return dialog.accept();
        });
        await openApp();
        await queryTab.navigateTo();
        await queryTab.executeQuery(
            `SELECT Id, Name, Phone FROM Account WHERE Name LIKE '${accountName}%' ORDER BY Name`
        );
        await queryTab.enableEditMode();
    });

    afterEach(async () => {
        await deleteAccounts(getExtensionContext().liveOrgs!.primary, accountName);
    });

    /** The Name and Phone shown for a record, and which of them are marked as unsaved */
    function getShown(recordId: string) {
        const { page } = getExtensionContext();
        return page.locator(`tr[data-record-id="${recordId}"]`).evaluate(row => {
            const inputs = [
                ...row.querySelectorAll<HTMLInputElement>('[data-testid="query-field-input"]'),
            ];
            const [Name, Phone] = inputs.map(input => input.value);
            const [isNameMarked, isPhoneMarked] = inputs.map(
                input => input.closest('td')!.dataset.modified === 'true'
            );
            return { Name, Phone, isNameMarked, isPhoneMarked };
        });
    }

    async function getSaved(recordId: string) {
        const { salesforce } = getExtensionContext();
        const { Name, Phone } = await salesforce.getRecord('Account', recordId, ['Name', 'Phone']);
        return { Name, Phone };
    }

    it('X-L-035: keeps only the row Salesforce rejected unsaved', async () => {
        // Setup: Account.Name holds 255 characters
        const { queryTab } = createPageObjects(getExtensionContext().page);
        const savedName = `${accountName} A saved`;
        const longName = `${accountName} B `.padEnd(256, 'x');
        await queryTab.editCell(0, 'Name', savedName);
        await queryTab.editCell(1, 'Name', longName);

        // Test
        await queryTab.saveChanges();

        // Asserts
        const phone = { Phone: OLD_PHONE, isPhoneMarked: false };
        expect({
            first: await getShown(firstId),
            second: await getShown(secondId),
        }).toEqual({
            first: { Name: savedName, isNameMarked: false, ...phone },
            second: { Name: longName, isNameMarked: true, ...phone },
        });
        expect((await getSaved(firstId)).Name).toBe(savedName);
        expect((await getSaved(secondId)).Name).toBe(`${accountName} B`);
        expect(messages).toHaveLength(1);
        expect(messages[0]).toContain(`Record ${secondId}:`);
        expect(messages[0]).toContain('max length=255');
        expect(messages[0]).not.toContain(firstId);

        // Test: correct the rejected row and save again
        const direct = recordDirectRequests();
        await queryTab.editCell(1, 'Name', `${accountName} B fixed`);
        await queryTab.saveChanges();
        direct.stop();

        // Asserts
        const sentIds = [firstId, secondId].filter(id =>
            direct.requests.some(request => request.url.endsWith(`/Account/${id}`))
        );
        expect(sentIds).toEqual([secondId]);
        expect(await queryTab.getChangesCount()).toBe(0);
        expect((await getSaved(secondId)).Name).toBe(`${accountName} B fixed`);
        expect(messages).toHaveLength(1);
    });

    it('X-L-036: keeps edits made while the save is running', async () => {
        // Setup: hold both save requests until the newer edits are typed
        const { page, context } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        const heldRoutes: Route[] = [];
        await context.route(/\/sobjects\/Account\/001\w+$/, route => {
            heldRoutes.push(route);
        });
        await queryTab.editCell(0, 'Name', `${accountName} A sent`);
        await queryTab.editCell(1, 'Phone', '555-0199');
        const saving = queryTab.saveChanges();
        await expect.poll(() => heldRoutes.length, { timeout: 10000 }).toBe(2);

        // Test: type a newer name in one row, and put the old phone back in the other
        await queryTab.editCell(0, 'Name', `${accountName} A newer`);
        await queryTab.editCell(1, 'Phone', OLD_PHONE);
        await Promise.all(heldRoutes.map(route => route.continue()));
        await saving;

        // Asserts
        expect({
            first: await getShown(firstId),
            second: await getShown(secondId),
        }).toEqual({
            first: {
                Name: `${accountName} A newer`,
                Phone: OLD_PHONE,
                isNameMarked: true,
                isPhoneMarked: false,
            },
            second: {
                Name: `${accountName} B`,
                Phone: OLD_PHONE,
                isNameMarked: false,
                isPhoneMarked: true,
            },
        });
        expect((await getSaved(firstId)).Name).toBe(`${accountName} A sent`);
        expect((await getSaved(secondId)).Phone).toBe('555-0199');

        // Test
        await context.unrouteAll();
        await queryTab.saveChanges();

        // Asserts
        expect(await queryTab.getChangesCount()).toBe(0);
        expect((await getSaved(firstId)).Name).toBe(`${accountName} A newer`);
        expect((await getSaved(secondId)).Phone).toBe(OLD_PHONE);
        expect(messages).toEqual([]);
    });
});
