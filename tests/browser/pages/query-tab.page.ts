import type { Page, Locator } from 'playwright';
import { BasePage } from './base.page';
import { MonacoHelpers } from '../helpers/monaco-helpers';

export class QueryTabPage extends BasePage {
    readonly monaco: MonacoHelpers;

    // Elements
    readonly executeBtn: Locator;
    readonly historyBtn: Locator;
    readonly settingsBtn: Locator;
    readonly resultsBtn: Locator;
    readonly toolingCheckbox: Locator;
    readonly deletedCheckbox: Locator;
    readonly editingCheckbox: Locator;
    readonly tabsContainer: Locator;
    readonly resultsContainer: Locator;
    readonly statusBadge: Locator;
    readonly searchInput: Locator;
    readonly saveBtn: Locator;
    readonly deleteBtn: Locator;
    readonly readOnlyNotice: Locator;
    readonly fieldInputs: Locator;

    constructor(page: Page) {
        super(page);
        this.monaco = new MonacoHelpers(page, '[data-testid="query-editor"]');

        this.executeBtn = page.locator('[data-testid="query-execute-btn"] button').first();
        this.historyBtn = page.locator('[data-testid="query-history-btn"]');
        this.settingsBtn = page.locator('[data-testid="query-settings-btn"]');
        this.resultsBtn = page.locator('[data-testid="query-results-btn"]');
        this.toolingCheckbox = page.locator('[data-testid="query-tooling-checkbox"]');
        this.deletedCheckbox = page.locator('[data-testid="query-deleted-checkbox"]');
        this.editingCheckbox = page.locator('[data-testid="query-editing-checkbox"]');
        this.tabsContainer = page.locator('[data-testid="query-tabs"]');
        this.resultsContainer = page.locator('[data-testid="query-results"]');
        this.statusBadge = page.locator('[role="alert"]').first();
        this.searchInput = page.locator('[data-testid="query-search-input"]');
        this.saveBtn = page.locator('[data-testid="query-save-btn"]');
        this.deleteBtn = page.locator('[data-testid="query-delete-btn"]');
        this.readOnlyNotice = page.locator('[data-testid="query-read-only-notice"]');
        this.fieldInputs = page.locator('[data-testid="query-field-input"]');
    }

    /**
     * Navigate to the Query tab
     */
    async navigateTo(): Promise<void> {
        // Check if already on query tab (must be visible, not just in DOM)
        const tabContent = this.page.locator('[data-testid="tab-content-query"]');
        const isVisible = await tabContent.isVisible();
        if (isVisible) return;

        // Go home first if in a feature view
        const homeScreen = this.page.locator('[data-testid="home-screen"]');
        if (!(await homeScreen.isVisible())) {
            await this.slowClick(this.page.locator('[data-testid="waffle-btn"]'));
            await homeScreen.waitFor({ state: 'visible', timeout: 5000 });
        }
        // Click feature tile
        await this.slowClick(this.page.locator('[data-testid="tile-query"]'));
        await this.page.waitForSelector('[data-testid="tab-content-query"]', { timeout: 5000 });
        await this.afterNavigation();
    }

    /**
     * Set a SOQL query without executing
     */
    async setQuery(query: string): Promise<void> {
        await this.delay('beforeType');
        await this.monaco.setValue(query);
    }

    /**
     * Execute a SOQL query
     */
    async executeQuery(query: string): Promise<void> {
        await this.delay('beforeType');
        await this.monaco.setValue(query);
        await this.slowClick(this.executeBtn);

        // Wait for query to complete - loading toast must resolve first, then success or error
        await this.page.waitForFunction(
            () => {
                const loading = document.querySelector('[role="alert"][data-type="loading"]');
                if (loading) return false;
                const result = document.querySelector(
                    '[role="alert"][data-type="success"], [role="alert"][data-type="error"]'
                );
                return result !== null;
            },
            undefined,
            { timeout: 30000 }
        );
    }

    /**
     * Execute query using Ctrl/Cmd+Enter
     */
    async executeWithShortcut(): Promise<void> {
        await this.monaco.pressExecuteShortcut();

        await this.page.waitForFunction(
            () => {
                const loading = document.querySelector('[role="alert"][data-type="loading"]');
                if (loading) return false;
                const result = document.querySelector(
                    '[role="alert"][data-type="success"], [role="alert"][data-type="error"]'
                );
                return result !== null;
            },
            undefined,
            { timeout: 30000 }
        );
    }

    /**
     * Get the status text and type
     */
    async getStatus(): Promise<{
        text: string;
        type: 'success' | 'error' | 'loading' | 'default';
    }> {
        const toast = this.page.locator('[role="alert"]').first();
        const text = (await toast.textContent()) || '';
        const type = (await toast.getAttribute('data-type')) as
            | 'success'
            | 'error'
            | 'loading'
            | null;
        return { text: text.trim(), type: type ?? 'default' };
    }

    /**
     * Whether the results panel is collapsed (body hidden)
     */
    async isResultsCollapsed(): Promise<boolean> {
        return !(await this.resultsContainer.isVisible());
    }

    /**
     * Get the number of records returned
     */
    async getResultsCount(): Promise<number> {
        const status = await this.getStatus();
        const match = status.text.match(/(\d+) records?/);
        return match ? parseInt(match[1], 10) : 0;
    }

    /**
     * Get the column headers from the results table
     */
    async getResultsHeaders(): Promise<string[]> {
        return this.page.$$eval('[data-testid="query-results"] table thead th', cells =>
            cells.map(c => c.textContent?.trim() || '')
        );
    }

    /**
     * Get the number of visible rows in the results table
     */
    async getResultsRowCount(): Promise<number> {
        return this.page.$$eval(
            '[data-testid="query-results"] table tbody tr',
            rows =>
                rows.filter(r => {
                    const style = window.getComputedStyle(r);
                    return style.display !== 'none';
                }).length
        );
    }

    /**
     * Get the count of row checkboxes in the results table
     */
    async getRowCheckboxes(): Promise<number> {
        return this.page.$$eval(
            '[data-testid="query-row-checkbox"]',
            checkboxes => checkboxes.length
        );
    }

    /**
     * Get the select-all checkbox locator
     */
    getSelectAllCheckbox(): Locator {
        return this.page.locator('[data-testid="query-select-all"]');
    }

    /**
     * Toggle the row checkbox at the given index (0-based)
     */
    async toggleRowCheckbox(rowIndex: number): Promise<void> {
        const checkboxes = await this.page.$$('[data-testid="query-row-checkbox"]');
        if (!checkboxes[rowIndex]) {
            throw new Error(`Row checkbox at index ${rowIndex} not found`);
        }
        await this.slowClick(checkboxes[rowIndex]);
    }

    /**
     * Get the number of selected rows
     */
    async getSelectedRowCount(): Promise<number> {
        return this.page.$$eval(
            '[data-testid="query-row-checkbox"]:checked',
            checkboxes => checkboxes.length
        );
    }

    /**
     * Click the delete selected button from the results dropdown
     */
    async deleteSelected(): Promise<void> {
        const isVisible = await this.deleteBtn.isVisible().catch(() => false);

        if (!isVisible) {
            await this.resultsBtn.click();
            await this.deleteBtn.waitFor({ state: 'visible', timeout: 5000 });
        }

        await this.slowClick(this.deleteBtn);
    }

    /**
     * Get the text of the delete button (shows selected count)
     */
    async getDeleteButtonText(): Promise<string> {
        const isVisible = await this.deleteBtn.isVisible().catch(() => false);

        if (!isVisible) {
            await this.resultsBtn.click();
            await this.deleteBtn.waitFor({ state: 'visible', timeout: 5000 });
        }

        return (await this.deleteBtn.textContent()) || '';
    }

    /**
     * Check if results contain a subquery toggle
     */
    async hasSubqueryResults(): Promise<boolean> {
        return this.page.isVisible(
            '[data-testid="query-results"] [data-testid="query-subquery-toggle"]'
        );
    }

    /**
     * Expand a subquery result at the given index
     */
    async expandSubquery(index: number): Promise<void> {
        const toggles = await this.page.$$(
            '[data-testid="query-results"] [data-testid="query-subquery-toggle"]'
        );
        if (toggles[index]) {
            await toggles[index].click();
        }
    }

    /**
     * Get text content of expanded subquery at index
     */
    async getSubqueryText(index: number): Promise<string> {
        // Subquery rows appear immediately after the parent row with the toggle
        const rows = await this.page.$$('[data-testid="query-results"] tbody tr');
        // The subquery content is in a nested table inside a colspan cell
        const subqueryTables = await this.page.$$(
            '[data-testid="query-results"] [data-testid="query-subquery-table"]'
        );
        if (subqueryTables[index]) {
            return (await subqueryTables[index].textContent()) || '';
        }
        return '';
    }

    /**
     * Get the list of open query tabs
     */
    async getOpenTabs(): Promise<string[]> {
        return this.page.$$eval('[data-testid="query-tab-label"]', tabs =>
            tabs.map(t => t.textContent?.trim() || '')
        );
    }

    /**
     * Close a query tab by index (0-based)
     */
    async closeTab(index: number): Promise<void> {
        const closeButtons = await this.page.$$('[data-testid="query-tab-close"]');
        if (closeButtons[index]) {
            await closeButtons[index].click();
        }
    }

    /**
     * Filter results using the search input
     */
    async filterResults(searchTerm: string): Promise<void> {
        await this.searchInput.fill(searchTerm);
        // Wait for debounce
        await this.page.waitForTimeout(300);
    }

    /**
     * Clear the results filter
     */
    async clearFilter(): Promise<void> {
        await this.searchInput.fill('');
        await this.page.waitForTimeout(300);
    }

    /**
     * Enable or disable Tooling API mode
     */
    async setToolingMode(enabled: boolean): Promise<void> {
        const isChecked = await this.toolingCheckbox.isChecked();
        if (isChecked !== enabled) {
            await this.settingsBtn.click();
            await this.toolingCheckbox.click();
        }
    }

    /**
     * Enable or disable Include Deleted mode
     */
    async setIncludeDeleted(enabled: boolean): Promise<void> {
        const isChecked = await this.deletedCheckbox.isChecked();
        if (isChecked !== enabled) {
            await this.settingsBtn.click();
            await this.deletedCheckbox.click();
        }
    }

    /**
     * Get the error message if query failed
     */
    async getErrorMessage(): Promise<string> {
        // Error message is displayed in the results container, not status badge
        const errorDiv = this.page.locator('[data-testid="query-results-error"]');
        if ((await errorDiv.count()) > 0) {
            return (await errorDiv.textContent()) || '';
        }
        return '';
    }

    /**
     * Enable edit mode by checking the editing checkbox
     */
    async enableEditMode(): Promise<void> {
        const isChecked = await this.editingCheckbox.isChecked();
        if (!isChecked) {
            await this.resultsBtn.click();
            await this.delay('beforeClick');
            await this.editingCheckbox.click();
            await this.delay('afterClick');
        }
    }

    /**
     * Disable edit mode by unchecking the editing checkbox
     */
    async disableEditMode(): Promise<void> {
        const isChecked = await this.editingCheckbox.isChecked();
        if (isChecked) {
            await this.resultsBtn.click();
            await this.delay('beforeClick');
            await this.editingCheckbox.click();
            await this.delay('afterClick');
        }
    }

    /**
     * Edit a cell in the results table
     */
    async editCell(rowIndex: number, fieldName: string, value: string): Promise<void> {
        await this.delay('beforeType');

        // Find the field index by matching header
        const headers = await this.getResultsHeaders();
        const fieldIndex = headers.indexOf(fieldName);
        if (fieldIndex === -1) {
            throw new Error(`Field ${fieldName} not found in results headers`);
        }

        // Get the input element for this cell
        const input = this.page.locator(
            `[data-testid="query-results"] table tbody tr:nth-child(${rowIndex + 1}) td:nth-child(${fieldIndex + 1}) [data-testid="query-field-input"]`
        );

        // Check if it's a checkbox or text input
        const inputType = await input.getAttribute('type');

        if (inputType === 'checkbox') {
            const shouldCheck = value.toLowerCase() === 'true';
            const isChecked = await input.isChecked();
            if (shouldCheck !== isChecked) {
                await this.slowClick(input);
            }
        } else {
            await input.fill(value);
            await this.delay('afterType');
        }
    }

    /**
     * Save changes to edited records
     */
    async saveChanges(): Promise<void> {
        // Wait for save button to be enabled (indicates changes are tracked)
        await this.page.waitForFunction(
            () => {
                const btn = document.querySelector('[data-testid="query-save-btn"]');
                return btn && !(btn as HTMLButtonElement).disabled;
            },
            undefined,
            { timeout: 5000 }
        );

        // Open the dropdown menu if not already open
        const isVisible = await this.saveBtn.isVisible().catch(() => false);

        if (!isVisible) {
            await this.resultsBtn.click();
            // Wait for the dropdown menu to actually open
            await this.saveBtn.waitFor({ state: 'visible', timeout: 5000 });
        }

        await this.slowClick(this.saveBtn);

        // Wait for save to complete
        await this.page.waitForFunction(
            () => {
                const loading = document.querySelector('[role="alert"][data-type="loading"]');
                if (loading) return false;
                const result = document.querySelector(
                    '[role="alert"][data-type="success"], [role="alert"][data-type="error"]'
                );
                return result !== null;
            },
            undefined,
            { timeout: 15000 }
        );
    }

    /**
     * Clear all pending changes
     */
    async clearChanges(): Promise<void> {
        // Wait for clear button to be enabled (indicates changes are tracked)
        await this.page.waitForFunction(
            () => {
                const btn = document.querySelector('[data-testid="query-clear-btn"]');
                return btn && !(btn as HTMLButtonElement).disabled;
            },
            undefined,
            { timeout: 5000 }
        );

        // Open the dropdown menu if not already open
        const clearBtn = this.page.locator('[data-testid="query-clear-btn"]');
        const isVisible = await clearBtn.isVisible().catch(() => false);

        if (!isVisible) {
            await this.resultsBtn.click();
            // Wait for the dropdown menu to actually open
            await clearBtn.waitFor({ state: 'visible', timeout: 5000 });
        }

        await this.slowClick(clearBtn);
    }

    /**
     * Get the number of pending changes
     */
    async getChangesCount(): Promise<number> {
        return this.page.$$eval(
            '[data-testid="query-results"] table tbody td[data-modified="true"]',
            cells => {
                const recordIds = new Set();
                cells.forEach(cell => {
                    const row = cell.closest('tr');
                    if (row) {
                        const recordId = row.getAttribute('data-record-id');
                        if (recordId) recordIds.add(recordId);
                    }
                });
                return recordIds.size;
            }
        );
    }

    /**
     * Export results as CSV
     */
    async exportCsv(): Promise<void> {
        await this.resultsBtn.click();
        await this.delay('beforeClick');
        const exportBtn = this.page.locator('[data-testid="query-export-btn"]');
        await this.slowClick(exportBtn);
    }

    /**
     * Bulk export using Salesforce Bulk API v2
     */
    async bulkExport(): Promise<void> {
        const triggerBtn = this.page.locator('[data-testid="query-execute-btn"] button').nth(1);
        await this.slowClick(triggerBtn);
        await this.delay('beforeClick');
        const bulkExportBtn = this.page.getByRole('button', { name: 'Bulk Export' });
        await this.slowClick(bulkExportBtn);

        // Wait for bulk export to complete (toast will show "Export complete" or error)
        await this.page.waitForFunction(
            () => {
                const successToast = document.querySelector('[role="alert"][data-type="success"]');
                if (successToast && (successToast.textContent || '').includes('Export complete'))
                    return true;
                const errorToast = document.querySelector('[role="alert"][data-type="error"]');
                return errorToast !== null;
            },
            undefined,
            { timeout: 120000 } // 2 min timeout for bulk jobs
        );
    }

    /**
     * Open history dropdown
     */
    async openHistory(): Promise<void> {
        await this.slowClick(this.historyBtn);
        await this.page.waitForSelector('[data-testid="query-history-modal"]', {
            state: 'visible',
            timeout: 5000,
        });
    }

    /**
     * Load a query from history by index
     */
    async loadFromHistory(index: number): Promise<void> {
        await this.openHistory();

        // Make sure we're on the history tab
        const historyTab = this.page.locator('[data-testid="query-history-tab"]');
        await this.slowClick(historyTab);

        await this.delay('beforeClick');
        const historyItems = await this.page.$$(
            '[data-testid="query-history-list"] [data-testid="script-item"]'
        );
        if (historyItems[index]) {
            await historyItems[index].click();
        } else {
            throw new Error(`History item ${index} not found`);
        }

        // Wait for modal to close
        await this.page.waitForSelector('[data-testid="query-history-modal"]', {
            state: 'hidden',
            timeout: 5000,
        });
    }

    /**
     * Delete a query from history by index
     */
    async deleteFromHistory(index: number): Promise<void> {
        await this.openHistory();

        // Make sure we're on the history tab
        const historyTab = this.page.locator('[data-testid="query-history-tab"]');
        await this.slowClick(historyTab);

        await this.delay('beforeClick');
        const items = this.page.locator(
            '[data-testid="query-history-list"] [data-testid="script-item"]'
        );
        const item = items.nth(index);
        if (!(await item.isVisible())) {
            throw new Error(`History item ${index} not found`);
        }
        await item.hover();
        await item.locator('[data-testid="script-action-delete"]').click();
    }

    /**
     * Close the history modal
     */
    async closeHistory(): Promise<void> {
        // Press Escape to close modal
        await this.page.keyboard.press('Escape');
        // Wait for modal to be removed from DOM
        await this.page.waitForSelector('[data-testid="query-history-modal"]', {
            state: 'hidden',
            timeout: 5000,
        });
    }

    /**
     * Get the number of items in history
     */
    async getHistoryCount(): Promise<number> {
        // Make sure we're on the history tab
        const historyTab = this.page.locator('[data-testid="query-history-tab"]');
        const isHistoryActive = await historyTab.evaluate(el => el.classList.contains('active'));
        if (!isHistoryActive) {
            await this.slowClick(historyTab);
        }

        const count = await this.page.$$eval(
            '[data-testid="query-history-list"] [data-testid="script-item"]',
            items => items.length
        );

        return count;
    }

    /**
     * Get the text of all history items
     */
    async getHistoryItems(): Promise<string[]> {
        // Make sure we're on the history tab
        const historyTab = this.page.locator('[data-testid="query-history-tab"]');
        const isHistoryActive = await historyTab.evaluate(el => el.classList.contains('active'));
        if (!isHistoryActive) {
            await this.slowClick(historyTab);
        }

        const items = await this.page.$$eval(
            '[data-testid="query-history-list"] [data-testid="script-preview"]',
            previews => previews.map(p => p.textContent?.trim() || '')
        );

        return items;
    }

    /**
     * Open favorites dropdown
     */
    async openFavorites(): Promise<void> {
        await this.slowClick(this.historyBtn);
        await this.page.waitForSelector('[data-testid="query-history-modal"]', {
            state: 'visible',
            timeout: 5000,
        });

        // Switch to favorites tab
        const favoritesTab = this.page.locator('[data-testid="query-favorites-tab"]');
        await this.slowClick(favoritesTab);

        // Wait for favorites list to be visible
        await this.page.waitForSelector('[data-testid="query-favorites-list"]', {
            state: 'visible',
            timeout: 5000,
        });
    }

    /**
     * Save current query to favorites with a label
     */
    async saveToFavorites(label: string): Promise<void> {
        await this.openHistory();

        // Wait for at least one history item to appear
        await this.page.waitForSelector(
            '[data-testid="query-history-list"] [data-testid="script-item"]',
            {
                state: 'visible',
                timeout: 5000,
            }
        );

        // Hover the first history item to reveal actions, then click favorite button
        await this.delay('beforeClick');
        const firstItem = this.page
            .locator('[data-testid="query-history-list"] [data-testid="script-item"]')
            .first();
        await firstItem.hover();
        const favoriteBtn = firstItem.locator('[data-testid="script-action-favorite"]');
        await this.slowClick(favoriteBtn);

        // Wait for favorite modal to open
        await this.page.waitForSelector('[data-testid="query-favorite-dialog"]', {
            state: 'visible',
            timeout: 5000,
        });

        // Enter label
        const labelInput = this.page.locator('[data-testid="query-favorite-input"]');
        await labelInput.fill(label);

        // Click save
        const saveBtn = this.page.locator('[data-testid="query-favorite-save"]');
        await this.slowClick(saveBtn);

        // Wait for favorite dialog to close
        await this.page.waitForSelector('[data-testid="query-favorite-dialog"]', {
            state: 'hidden',
            timeout: 5000,
        });

        // Wait for history modal to close (it closes when favorite button is clicked)
        await this.page.waitForSelector('[data-testid="query-history-modal"]', {
            state: 'hidden',
            timeout: 5000,
        });
    }

    /**
     * Load a query from favorites by index
     */
    async loadFromFavorites(index: number): Promise<void> {
        await this.openFavorites();

        await this.delay('beforeClick');
        const favoriteItems = await this.page.$$(
            '[data-testid="query-favorites-list"] [data-testid="script-item"]'
        );
        if (favoriteItems[index]) {
            await favoriteItems[index].click();
        } else {
            throw new Error(`Favorite item ${index} not found`);
        }

        // Wait for modal to close
        await this.page.waitForSelector('[data-testid="query-history-modal"]', {
            state: 'hidden',
            timeout: 5000,
        });
    }

    /**
     * Delete a query from favorites by index
     */
    async deleteFromFavorites(index: number): Promise<void> {
        await this.openFavorites();

        await this.delay('beforeClick');
        const items = this.page.locator(
            '[data-testid="query-favorites-list"] [data-testid="script-item"]'
        );
        const item = items.nth(index);
        if (!(await item.isVisible())) {
            throw new Error(`Favorite item ${index} not found`);
        }
        await item.hover();
        await item.locator('[data-testid="script-action-delete"]').click();
    }

    /**
     * Refresh the current tab
     */
    async refreshTab(): Promise<void> {
        const refreshBtn = this.page.locator('[data-testid="query-tab-refresh"]');
        await this.slowClick(refreshBtn);

        // Wait for refresh to complete
        await this.page.waitForFunction(
            () => {
                const toast = document.querySelector(
                    '[role="alert"][data-type="success"], [role="alert"][data-type="error"]'
                );
                return toast !== null;
            },
            undefined,
            { timeout: 30000 }
        );
    }

    /**
     * Click a record ID field to open Record Viewer
     */
    async clickRecordId(rowIndex: number): Promise<void> {
        // Find the Id column (should be first column)
        const headers = await this.getResultsHeaders();
        const idIndex = headers.indexOf('Id');
        if (idIndex === -1) {
            throw new Error('Id field not found in results headers');
        }

        const idLink = this.page.locator(
            `[data-testid="query-results"] table tbody tr:nth-child(${rowIndex + 1}) td:nth-child(${idIndex + 1}) [data-testid="query-id-link"]`
        );

        await this.slowClick(idLink);
    }

    /**
     * Switch to a specific result tab by index
     */
    async switchToTab(index: number): Promise<void> {
        const tabLabels = await this.page.$$('[data-testid="query-tab-label"]');
        if (tabLabels[index]) {
            await this.slowClick(tabLabels[index]);
            await this.delay('afterClick');
        } else {
            throw new Error(`Tab ${index} not found`);
        }
    }

    /**
     * Get the index of the currently active result tab
     */
    async getActiveTab(): Promise<number> {
        const tabs = await this.page.$$('[data-testid="query-tabs"] [data-testid="query-tab"]');
        for (let i = 0; i < tabs.length; i++) {
            const isActive = await tabs[i].evaluate(
                el => el.getAttribute('data-active') === 'true'
            );
            if (isActive) return i;
        }
        return -1;
    }

    /**
     * Collapse an expanded subquery
     */
    async collapseSubquery(index: number): Promise<void> {
        const toggles = await this.page.$$(
            '[data-testid="query-results"] [data-testid="query-subquery-toggle"]'
        );
        if (toggles[index]) {
            // Check if already expanded
            const expanded = await toggles[index].evaluate(
                el => el.getAttribute('data-expanded') === 'true'
            );
            if (expanded) {
                await this.slowClick(toggles[index]);
            }
        } else {
            throw new Error(`Subquery toggle ${index} not found`);
        }
    }

    /**
     * Check if a subquery is visible (expanded)
     */
    async isSubqueryVisible(index: number): Promise<boolean> {
        const subqueryTables = await this.page.$$(
            '[data-testid="query-results"] [data-testid="query-subquery-table"]'
        );
        if (subqueryTables[index]) {
            const isVisible = await subqueryTables[index].isVisible();
            return isVisible;
        }
        return false;
    }
}
