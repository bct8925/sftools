/**
 * Live extension tests: switching org while work is running or unsaved (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-014 .. X-L-016
 * - X-L-014: A switch stops a Data Import, names the org to check, and leaves no Bulk Job running
 * - X-L-015: A switch stops a debug Apex run and names the org to check
 * - X-L-016: Unsaved query edits: "Cancel" keeps them, "OK" switches and makes them read-only
 *
 * Needs both orgs. Changes in the primary org: up to 402 Accounts named "sftools live <timestamp>",
 * and the debug setup of the current user. afterEach deletes what the test added.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getExtensionContext, createPageObjects, openApp } from '../test-utils';
import type { LiveOrg } from '../live-org';
import {
    buildSlowInsert,
    deleteAccounts,
    deleteNewDebugRecords,
    getAccountIds,
    getBulkJobState,
    getDebugRecords,
    type DebugRecords,
} from '../../shared/live-org-api';
import { getStorage, recordDirectRequests, setStorage } from './live-utils';

const FINISHED_JOB_STATES = ['JobComplete', 'Aborted', 'Failed'];

describe('Extension live mode: switching org during work (X-L-014..016)', () => {
    let primary: LiveOrg;
    let second: LiveOrg;
    let direct: ReturnType<typeof recordDirectRequests>;
    let connections: unknown;
    let debugRecords: DebugRecords;
    let accountName: string;

    beforeEach(async ({ skip }) => {
        const { liveOrgs } = getExtensionContext();
        if (!liveOrgs?.second) skip('Second org not logged in (SFTOOLS_LIVE_ORG_2)');
        primary = liveOrgs!.primary;
        second = liveOrgs!.second!;
        accountName = `sftools live ${Date.now()}`;
        connections = await getStorage('connections');
        debugRecords = await getDebugRecords(primary);
        direct = recordDirectRequests();
    });

    afterEach(async () => {
        direct.stop();
        await setStorage({ connections, apexEditorSettings: {} });
        await deleteAccounts(primary, accountName);
        await deleteNewDebugRecords(primary, debugRecords);
    });

    function requestsTo(org: LiveOrg, part: string): string[] {
        return direct.requests
            .map(request => request.url)
            .filter(url => url.startsWith(org.instanceUrl) && url.includes(part));
    }

    /** Switch as a user must: the progress toast covers the org picker until it is closed */
    async function switchDuringWork(): Promise<void> {
        const { page } = getExtensionContext();
        await page.locator('[role="alert"]').getByRole('button').click();
        await createPageObjects(page).queryTab.switchConnection(second.label);
    }

    it('X-L-014: stops a Data Import and aborts its Bulk Job', async () => {
        // Setup: 402 rows at the smallest Job Size make three Bulk Jobs
        const { page } = getExtensionContext();
        const { dataImportTab } = createPageObjects(page);
        page.on('dialog', dialog => void dialog.accept());
        await openApp();
        await dataImportTab.navigateTo();
        await dataImportTab.selectObject('Account');
        const names = Array.from({ length: 402 }, (_, i) => `${accountName} ${i}`);
        await dataImportTab.uploadCsv(['Name', ...names].join('\n'));
        await dataImportTab.setJobSize(200);
        await expect.poll(() => dataImportTab.isExecuteButtonDisabled()).toBe(false);

        // Test: switch once the first Bulk Job exists
        await dataImportTab.executeBtn.click();
        await expect.poll(() => requestsTo(primary, '/batches').length, { timeout: 20000 }).toBe(1);
        await switchDuringWork();

        // Asserts
        await expect
            .poll(() => dataImportTab.tabContent.innerText(), { timeout: 20000 })
            .toContain(`Check ${primary.label}`);
        const jobIds = new Set(
            requestsTo(primary, '/jobs/ingest/').map(url => url.match(/ingest\/(\w+)/)![1])
        );
        expect(jobIds.size).toBe(1);
        const [jobId] = jobIds;
        await expect
            .poll(() => getBulkJobState(primary, jobId), { timeout: 60000, interval: 2000 })
            .toBeOneOf(FINISHED_JOB_STATES);
        expect((await getAccountIds(primary, accountName)).length).toBeLessThanOrEqual(200);
        expect(requestsTo(second, '/jobs/ingest')).toEqual([]);
        expect(await getAccountIds(second, accountName)).toEqual([]);
    });

    it('X-L-015: stops a debug Apex run', async () => {
        // Setup
        const { page } = getExtensionContext();
        const { apexTab } = createPageObjects(page);
        await setStorage({ apexEditorSettings: { debug: true } });
        await openApp();
        await apexTab.navigateTo();
        await apexTab.setCode(buildSlowInsert(accountName, 1));

        // Test: switch while Salesforce runs the Apex
        await apexTab.executeBtn.click();
        await expect
            .poll(() => requestsTo(primary, '/executeAnonymous').length, { timeout: 20000 })
            .toBe(1);
        await switchDuringWork();

        // Asserts: it did run, so the message must send the user to the first org
        await expect
            .poll(() => apexTab.getLogContent(), { timeout: 30000 })
            .toContain(`Check ${primary.label}`);
        expect(await getAccountIds(primary, accountName)).toHaveLength(1);
        for (const part of ['/executeAnonymous', 'TraceFlag', 'ApexLog']) {
            expect(requestsTo(second, part)).toEqual([]);
        }
        expect(await getAccountIds(second, accountName)).toEqual([]);
    });

    it('X-L-016: asks before leaving an unsaved query edit', async () => {
        // Setup
        const { page, salesforce } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        await salesforce.createAccount(accountName);
        const prompts: string[] = [];
        let isAccepting = false;
        page.on('dialog', dialog => {
            prompts.push(dialog.message());
            return isAccepting ? dialog.accept() : dialog.dismiss();
        });
        await openApp();
        await queryTab.navigateTo();
        await queryTab.executeQuery(`SELECT Id, Name FROM Account WHERE Name = '${accountName}'`);
        await queryTab.enableEditMode();
        await queryTab.editCell(0, 'Name', `${accountName} edited`);

        // Test
        await queryTab.switchConnection(second.label);

        // Asserts
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('unsaved changes in Query');
        expect((await queryTab.getActiveConnectionLabel()).trim()).toBe(primary.label);
        expect(await queryTab.getChangesCount()).toBe(1);

        // Test
        isAccepting = true;
        await queryTab.switchConnection(second.label);

        // Asserts
        await queryTab.readOnlyNotice.waitFor();
        expect(prompts).toHaveLength(2);
        expect((await queryTab.getActiveConnectionLabel()).trim()).toBe(second.label);
        expect(await queryTab.fieldInputs.first().isDisabled()).toBe(true);
        expect(await queryTab.saveBtn.isDisabled()).toBe(true);
        expect(await getAccountIds(primary, `${accountName} edited`)).toEqual([]);
    });
});
