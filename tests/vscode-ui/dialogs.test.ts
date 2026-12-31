/**
 * Live tests of the dialogs sftools shows in a real VS Code window
 *
 * Test IDs: VS-U-001 .. VS-U-003
 * - VS-U-001: Unsaved query edits: "Cancel" keeps them, "OK" switches and makes them read-only
 * - VS-U-002: Deleting a query result asks first: "Cancel" keeps the record, "OK" deletes it
 * - VS-U-003: A Data Import asks first: "Cancel" sends nothing, "OK" imports the rows
 *
 * Changes in the primary org: a few Accounts named "sftools live <timestamp>", deleted afterwards.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { getOrgAuth } from '../../scripts/lib/sf-org-auth.js';
import { DataImportTabPage } from '../browser/pages/data-import-tab.page';
import { QueryTabPage } from '../browser/pages/query-tab.page';
import { SalesforceClient } from '../browser/services/salesforce-client';
import { deleteAccounts, getAccountIds } from '../shared/live-org-api';
import type { BasePage } from '../browser/pages/base.page';
import { answerDialog, openTool, openVsCode, type VsCodeWindow } from './vscode-window';

const primary = getOrgAuth(process.env.SFTOOLS_LIVE_ORG || 'sftools-test');
const second = getOrgAuth(process.env.SFTOOLS_LIVE_ORG_2 || 'sftools-test-2');

describe('sftools dialogs in a VS Code window (VS-U-001..003)', () => {
    const salesforce = new SalesforceClient();
    let vscode: VsCodeWindow;
    let accountName: string;

    beforeAll(async () => {
        salesforce.setCredentials(primary.accessToken, primary.instanceUrl);
        vscode = await openVsCode(primary.username);
    });

    afterAll(async () => {
        await vscode?.close();
    });

    beforeEach(() => {
        accountName = `sftools live ${Date.now()}`;
    });

    afterEach(async () => {
        await deleteAccounts(primary, accountName);
    });

    /** The org list comes from the sf CLI, which takes a few seconds */
    async function waitForOrg(tool: BasePage): Promise<void> {
        await expect
            .poll(() => tool.getActiveConnectionLabel(), { timeout: 30000 })
            .toContain(primary.alias);
    }

    async function openQueryResult(): Promise<QueryTabPage> {
        await salesforce.createAccount(accountName);
        const queryTab = new QueryTabPage(
            await openTool(vscode.window, 'Query (SOQL)', 'query-editor')
        );
        await waitForOrg(queryTab);
        await queryTab.executeQuery(`SELECT Id, Name FROM Account WHERE Name = '${accountName}'`);
        await queryTab.enableEditMode();
        return queryTab;
    }

    it('VS-U-002: asks before deleting a record', async () => {
        // Setup
        const queryTab = await openQueryResult();
        await queryTab.toggleRowCheckbox(0);

        // Test
        await queryTab.deleteSelected();
        const question = await answerDialog(vscode.window, 'Cancel');

        // Asserts
        expect(question).toContain('Delete 1 record(s)? This cannot be undone.');
        expect(await getAccountIds(primary, accountName)).toHaveLength(1);

        // Test
        await queryTab.deleteSelected();
        await answerDialog(vscode.window, 'OK');

        // Asserts
        await expect
            .poll(() => getAccountIds(primary, accountName), { timeout: 20000 })
            .toEqual([]);
    });

    it('VS-U-003: asks before a Data Import', async () => {
        // Setup
        const dataImportTab = new DataImportTabPage(
            await openTool(vscode.window, 'Data Import', 'data-import-operation-section')
        );
        await waitForOrg(dataImportTab);
        await dataImportTab.selectObject('Account');
        await dataImportTab.uploadCsv(`Name\n${accountName} 1\n${accountName} 2`);
        await expect.poll(() => dataImportTab.isExecuteButtonDisabled()).toBe(false);

        // Test
        await dataImportTab.executeBtn.click();
        const question = await answerDialog(vscode.window, 'Cancel');

        // Asserts
        expect(question).toContain('Insert 2 Account records? This cannot be undone.');
        expect(await dataImportTab.executeBtn.isVisible()).toBe(true);
        expect(await getAccountIds(primary, accountName)).toEqual([]);

        // Test
        await dataImportTab.executeBtn.click();
        await answerDialog(vscode.window, 'OK');

        // Asserts
        await dataImportTab.results.waitFor({ timeout: 60000 });
        expect(await dataImportTab.results.innerText()).toContain('2 succeeded');
        expect(await getAccountIds(primary, accountName)).toHaveLength(2);
    });

    // Last, because it leaves VS Code on the second org
    it('VS-U-001: asks before leaving an unsaved query edit', async () => {
        // Setup
        const queryTab = await openQueryResult();
        const label = await queryTab.getActiveConnectionLabel();
        await queryTab.editCell(0, 'Name', `${accountName} edited`);

        // Test
        await queryTab.switchConnection(second.alias);
        const question = await answerDialog(vscode.window, 'Cancel');

        // Asserts
        expect(question).toContain('unsaved changes in Query');
        expect(await queryTab.getActiveConnectionLabel()).toBe(label);
        expect(await queryTab.getChangesCount()).toBe(1);

        // Test
        await queryTab.switchConnection(second.alias);
        await answerDialog(vscode.window, 'OK');

        // Asserts
        await queryTab.readOnlyNotice.waitFor({ timeout: 15000 });
        expect(await queryTab.getActiveConnectionLabel()).toContain(second.alias);
        expect(await queryTab.fieldInputs.first().isDisabled()).toBe(true);
        expect(await getAccountIds(primary, `${accountName} edited`)).toEqual([]);
    });
});
