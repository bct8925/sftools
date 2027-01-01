import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToRecord,
    setMockConnections,
    MockRouter,
} from '../../test-utils';

/**
 * Test the Record Viewer when another window removes its Connection
 *
 * Test IDs: CR-F-002
 * - CR-F-002: The page keeps the edits, turns off Save and says why
 */
describe('RecordConnectionRemovedTest', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onDescribe('Account', [
            { name: 'Id', label: 'Record ID', type: 'id', updateable: false },
            { name: 'Name', label: 'Account Name', type: 'string', updateable: true },
        ]);
        router.onQuery(/\/query\/?\?q=.*FROM%20Account%20WHERE%20Id/, [
            { attributes: { type: 'Account' }, Id: '001MOCKACCOUNT01', Name: 'Original Name' },
        ]);
        await setupMocks(router);
    });

    it('CR-F-002: turns off Save and keeps the edits', async () => {
        // Setup
        const { page } = getTestContext();
        const { recordPage } = createPageObjects(page);
        await navigateToRecord('Account', '001MOCKACCOUNT01');
        await recordPage.waitForLoad();
        await recordPage.setFieldValue('Name', 'Updated Name');

        // Test
        await setMockConnections([]);
        await page.getByText('The connection for this record was removed').waitFor();

        // Asserts
        expect(await recordPage.isSaveEnabled()).toBe(false);
        expect(await recordPage.getFieldValue('Name')).toBe('Updated Name');
    });
});
