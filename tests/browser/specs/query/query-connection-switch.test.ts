/**
 * Test Query results across a change of Active Connection
 *
 * Test IDs: Q-F-040, Q-F-041, Q-F-042
 * - Q-F-040: Cancel the switch - the Connection and the unsaved edit are kept
 * - Q-F-041: Accept the switch - old results are read-only and nothing can be saved or deleted
 * - Q-F-042: No unsaved edits - the switch happens without a prompt
 */

import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    MockRouter,
} from '../../test-utils';
import { QueryEditableResultsScenario } from '../../../shared/mocks/mock-scenarios.js';

const ACCOUNT_FIELDS = [
    { name: 'Id', label: 'Account ID', type: 'id', updateable: false, calculated: false },
    { name: 'Name', label: 'Account Name', type: 'string', updateable: true, calculated: false },
];
const OTHER_LABEL = 'Other Sandbox';

/** Save a second Connection, run a query with editing on, and select the first row */
async function openEditableResults() {
    const { page } = getTestContext();
    const { queryTab } = createPageObjects(page);

    await navigateToExtension();
    await page.evaluate(label => {
        const mock = window.__chromeMock!;
        const [first] = mock.getStorage().connections as Record<string, unknown>[];
        const connections = [
            first,
            {
                ...first,
                id: 'other-connection',
                label,
                instanceUrl: 'https://other.my.salesforce.com',
                lastUsedAt: 0,
            },
        ];
        mock.setStorage({ connections });
        mock.triggerStorageChange({ connections: { newValue: connections } });
    }, OTHER_LABEL);
    await queryTab.navigateTo();
    await queryTab.executeQuery('SELECT Id, Name FROM Account');
    await queryTab.enableEditMode();
    await queryTab.toggleRowCheckbox(0);

    return queryTab;
}

/** Switch to the second Connection, answering any prompt, and return the prompts shown */
async function switchConnection(accept: boolean): Promise<string[]> {
    const { page } = getTestContext();
    const prompts: string[] = [];
    page.on('dialog', async dialog => {
        prompts.push(dialog.message());
        await (accept ? dialog.accept() : dialog.dismiss());
    });

    await page.click('[data-testid="connection-selector-btn"]');
    await page.click(`[data-testid="connection-dropdown"] >> text=${OTHER_LABEL}`);

    return prompts;
}

const selectorLabel = () =>
    getTestContext().page.locator('[data-testid="connection-selector-btn"]').innerText();

describe('Q-F-040-042: Query results across a Connection switch', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.usePreset(QueryEditableResultsScenario);
        router.onDescribe('Account', ACCOUNT_FIELDS);
        await setupMocks(router);
    });

    it('Q-F-040: cancelling keeps the Connection and the unsaved edit', async () => {
        const { page } = getTestContext();
        const queryTab = await openEditableResults();
        await queryTab.editCell(0, 'Name', 'Changed');
        const originalLabel = await selectorLabel();

        const prompts = await switchConnection(false);

        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('unsaved changes in Query');
        expect(await selectorLabel()).toBe(originalLabel);
        expect(await queryTab.getChangesCount()).toBe(1);
        expect(await page.locator('[data-testid="query-save-btn"]').isDisabled()).toBe(false);
    });

    it('Q-F-041: accepting leaves the old results read-only', async () => {
        const { page } = getTestContext();
        const queryTab = await openEditableResults();
        await queryTab.editCell(0, 'Name', 'Changed');

        const prompts = await switchConnection(true);

        expect(prompts).toHaveLength(1);
        await page.waitForSelector('[data-testid="query-read-only-notice"]');
        const input = page.locator('[data-testid="query-field-input"]').first();
        expect(await input.inputValue()).toBe('Changed');
        expect(await input.isDisabled()).toBe(true);
        expect(await queryTab.getRowCheckboxes()).toBe(0);
        expect(await page.locator('[data-testid="query-save-btn"]').isDisabled()).toBe(true);
        expect(await page.locator('[data-testid="query-delete-btn"]').isDisabled()).toBe(true);
    });

    it('Q-F-042: switching without unsaved edits does not prompt', async () => {
        const { page } = getTestContext();
        await openEditableResults();

        const prompts = await switchConnection(true);

        await page.waitForSelector('[data-testid="query-read-only-notice"]');
        expect(prompts).toHaveLength(0);
        expect(await selectorLabel()).toContain(OTHER_LABEL);
    });
});
