/**
 * Live extension tests: requests Salesforce refuses are shown as failed (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-020 .. X-L-024
 * - X-L-020: Record Viewer: saving a record deleted meanwhile shows the error and keeps the edit
 * - X-L-021: Query: saving a record deleted meanwhile shows the error and keeps the edit
 * - X-L-022: Query: deleting a record that is already gone counts as deleted
 * - X-L-023: An unknown object shows Salesforce's error, which isn't stored as its describe
 * - X-L-024: Bulk deletes give the real count and name the row Salesforce refused
 *
 * Changes in the primary org, all named "sftools live <timestamp>" (or with underscores): up to
 * 1 Account per test, 1 draft flow, 1 debug level and 2 trace flags. afterEach deletes what is left.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Route } from 'playwright';
import { UtilsTabPage } from '../../browser/pages/utils-tab.page';
import { getExtensionContext, createPageObjects, openApp, openRecord } from '../test-utils';
import type { LiveOrg } from '../live-org';
import {
    createDraftFlow,
    createFutureTraceFlags,
    deleteAccounts,
    deleteNewDebugRecords,
    deleteToolingRecord,
    getDebugRecords,
    getFlowVersionIds,
    type DebugRecords,
} from '../../shared/live-org-api';
import { getStorage } from './live-utils';

const DELETED_MESSAGE = 'entity is deleted';

describe('Extension live mode: requests Salesforce refuses (X-L-020..024)', () => {
    let primary: LiveOrg;
    let recordName: string;
    let developerName: string;
    let debugRecords: DebugRecords;
    let alerts: string[];

    beforeEach(async () => {
        const { liveOrgs, page } = getExtensionContext();
        primary = liveOrgs!.primary;
        recordName = `sftools live ${Date.now()}`;
        developerName = recordName.replaceAll(' ', '_');
        debugRecords = await getDebugRecords(primary);
        alerts = [];
        page.on('dialog', dialog => {
            if (dialog.type() === 'alert') alerts.push(dialog.message());
            return dialog.accept();
        });
    });

    afterEach(async () => {
        await deleteAccounts(primary, recordName);
        for (const id of await getFlowVersionIds(primary, developerName)) {
            await deleteToolingRecord(primary, 'Flow', id);
        }
        await deleteNewDebugRecords(primary, debugRecords);
    });

    /** The message that says how the work ended. Read once, because it closes by itself. */
    async function getResultToast(): Promise<{ type: string | null; text: string }> {
        const { page } = getExtensionContext();
        const toast = page
            .locator('[role="alert"][data-type="success"], [role="alert"][data-type="error"]')
            // Left from the query that set the test up
            .filter({ hasNotText: 'record(s)' })
            .first();
        await toast.waitFor({ timeout: 20000 });
        return { type: await toast.getAttribute('data-type'), text: await toast.innerText() };
    }

    /** Show an Account in the Query tab, then delete it behind the tab's back */
    async function queryDeletedAccount() {
        const { page, salesforce } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        const accountId = await salesforce.createAccount(recordName);
        await openApp();
        await queryTab.navigateTo();
        await queryTab.executeQuery(`SELECT Id, Name FROM Account WHERE Name = '${recordName}'`);
        await queryTab.enableEditMode();
        await salesforce.deleteRecord('Account', accountId);
        return queryTab;
    }

    it('X-L-020: Record Viewer save of a deleted record', async () => {
        // Setup
        const { page, salesforce } = getExtensionContext();
        const { recordPage } = createPageObjects(page);
        const accountId = await salesforce.createAccount(recordName);
        await openRecord('Account', accountId);
        await recordPage.waitForLoad();
        await recordPage.setFieldValue('Name', `${recordName} edited`);
        await salesforce.deleteRecord('Account', accountId);

        // Test
        await recordPage.saveBtn.click();

        // Asserts
        expect(await getResultToast()).toEqual({
            type: 'error',
            text: expect.stringContaining('Save Failed'),
        });
        await expect.poll(() => alerts).toEqual([expect.stringContaining(DELETED_MESSAGE)]);
        expect(await recordPage.isFieldModified('Name')).toBe(true);
    });

    it('X-L-021: Query save of a deleted record', async () => {
        // Setup
        const queryTab = await queryDeletedAccount();
        await queryTab.editCell(0, 'Name', `${recordName} edited`);

        // Test
        await queryTab.saveChanges();

        // Asserts
        expect(await getResultToast()).toEqual({
            type: 'error',
            text: expect.stringContaining('Save Failed'),
        });
        await expect.poll(() => alerts).toEqual([expect.stringContaining(DELETED_MESSAGE)]);
        expect(await queryTab.getChangesCount()).toBe(1);
    });

    it('X-L-022: Query delete of a record that is already gone', async () => {
        // Setup
        const queryTab = await queryDeletedAccount();
        await queryTab.toggleRowCheckbox(0);

        // Test
        await queryTab.deleteSelected();

        // Asserts
        expect(await getResultToast()).toEqual({
            type: 'success',
            text: expect.stringContaining('Deleted'),
        });
        expect(alerts).toEqual([]);
        await expect.poll(() => queryTab.getRowCheckboxes()).toBe(0);
    });

    it('X-L-023: describe of an unknown object', async () => {
        // Setup
        const { salesforce } = getExtensionContext();

        // Test
        await openRecord('SftoolsLiveUnknown__c', '001000000000000AAA');

        // Asserts
        expect(await getResultToast()).toEqual({
            type: 'error',
            text: expect.stringContaining('The requested resource does not exist'),
        });
        const cache = await getStorage<{ objects: Record<string, unknown> }>(
            `describeCache_${salesforce.getConnectionId()}`
        );
        expect(cache?.objects ?? {}).not.toHaveProperty('SftoolsLiveUnknown__c');
    });

    it('X-L-024: flow cleanup of a version that is already gone', async () => {
        // Setup
        const { page } = getExtensionContext();
        const utilsTab = new UtilsTabPage(page);
        const [firstVersionId] = await createDraftFlow(primary, developerName);
        await openApp();
        await utilsTab.navigateTo();
        await utilsTab.searchFlows(developerName);
        await utilsTab.selectFlow(developerName);
        await utilsTab.flowVersionsSection.waitFor();
        await deleteToolingRecord(primary, 'Flow', firstVersionId);

        // Test
        await utilsTab.deleteInactiveVersions();

        // Asserts
        expect(await utilsTab.getFlowCleanupStatus()).toEqual({
            type: 'error',
            text: 'Deleted 1 of 2 versions. 1 failed.',
        });
        await expect.poll(() => alerts).toEqual([expect.stringContaining('Version 1: ')]);
        expect(await getFlowVersionIds(primary, developerName)).toEqual([]);
    });

    it('X-L-024: delete of all trace flags when one is already gone', async () => {
        // Setup: the button deletes every flag in the org, so the list Salesforce returns is cut
        // down to this test's flags, and a delete of any other record is blocked
        const { page, context } = getExtensionContext();
        const { debugLogsTab } = createPageObjects(page);
        const flagIds = await createFutureTraceFlags(primary, developerName);
        let interceptedCount = 0;
        const guard = async (route: Route) => {
            interceptedCount++;
            const request = route.request();
            const url = new URL(request.url());
            if (url.searchParams.get('q') === 'SELECT Id FROM TraceFlag') {
                url.searchParams.set(
                    'q',
                    `SELECT Id FROM TraceFlag WHERE DebugLevel.DeveloperName = '${developerName}'`
                );
                const response = await route.fetch({ url: url.href });
                await deleteToolingRecord(primary, 'TraceFlag', flagIds[0]);
                return route.fulfill({ response });
            }

            const body = request.postData() ?? '';
            const targets = [...body.matchAll(/sobjects\/\w+\/(\w+)/g)].map(match => match[1]);
            const isOwn = targets.every(id => flagIds.includes(id));
            return isOwn ? route.continue() : route.abort();
        };
        await context.route(/\.salesforce\.com\//, guard);
        await openApp();
        await debugLogsTab.navigateTo();
        await debugLogsTab.openSettings();
        // Without proof that the guard sees the service worker's requests, delete nothing
        await expect.poll(() => interceptedCount).toBeGreaterThan(0);

        // Test
        await debugLogsTab.deleteFlagsBtn.click();

        // Asserts
        expect(await getResultToast()).toEqual({
            type: 'error',
            text: expect.stringContaining('Deleted 1 of 2 trace flags. 1 failed.'),
        });
        await expect.poll(() => alerts).toEqual([expect.stringContaining(`${flagIds[0]}: `)]);
        const { TraceFlag: flagsLeft } = await getDebugRecords(primary);
        expect(flagsLeft.sort()).toEqual(debugRecords.TraceFlag.sort());
    });
});
