/**
 * Extension Record Viewer
 *
 * Test IDs: RV-E-001
 * - RV-E-001: The record viewer page opens from chrome-extension:// and shows record fields
 */

import { describe, it, beforeEach, expect } from 'vitest';
import {
    getExtensionContext,
    createPageObjects,
    setupMocks,
    openRecord,
    MockRouter,
} from '../test-utils';

describe('RV-E-001: Record viewer in the real extension', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onDescribe('Account', [
            { name: 'Id', label: 'Record ID', type: 'id', updateable: false },
            { name: 'Name', label: 'Account Name', type: 'string', updateable: true },
            { name: 'Phone', label: 'Phone', type: 'phone', updateable: true },
        ]);
        router.onQuery(/\/query\/?\?q=.*FROM%20Account%20WHERE%20Id/, [
            {
                attributes: { type: 'Account' },
                Id: '001MOCKACCOUNT01',
                Name: 'Acme Corporation',
                Phone: '555-1234',
            },
        ]);
        await setupMocks(router);
    });

    it('opens a record and shows its fields', async () => {
        const { page, pageErrors } = getExtensionContext();
        const { recordPage } = createPageObjects(page);

        await openRecord('Account', '001MOCKACCOUNT01');
        await recordPage.waitForLoad();

        expect(await recordPage.getObjectName()).toContain('Account');
        expect(await recordPage.getRecordId()).toContain('001MOCKACCOUNT01');
        expect(await recordPage.getFieldValue('Name')).toBe('Acme Corporation');
        expect(await recordPage.getFieldValue('Phone')).toBe('555-1234');
        expect(await recordPage.isFieldEditable('Id')).toBe(false);
        expect(await recordPage.isFieldEditable('Name')).toBe(true);

        expect(pageErrors).toEqual([]);
    });
});
