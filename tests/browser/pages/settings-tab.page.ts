import type { Page, Locator } from 'playwright';
import { BasePage } from './base.page';

export class SettingsTabPage extends BasePage {
    // Theme elements
    readonly systemThemeRadio: Locator;
    readonly lightThemeRadio: Locator;
    readonly darkThemeRadio: Locator;

    readonly proxyToggle: Locator;

    // Connection list elements
    readonly connectionList: Locator;
    readonly connectionItems: Locator;
    readonly addConnectionBtn: Locator;
    readonly addSessionTypeSelect: Locator;
    readonly sessionBadge: Locator;
    readonly reauthButton: Locator;

    // Edit modal elements
    readonly editModal: Locator;
    readonly editLabelInput: Locator;
    readonly editSaveBtn: Locator;
    readonly editSessionTypeSelect: Locator;

    constructor(page: Page) {
        super(page);

        // Theme radio buttons
        this.systemThemeRadio = page.locator('[data-testid="settings-theme-radio-system"]');
        this.lightThemeRadio = page.locator('[data-testid="settings-theme-radio-light"]');
        this.darkThemeRadio = page.locator('[data-testid="settings-theme-radio-dark"]');

        this.proxyToggle = page.getByLabel('Enable Local Proxy');

        // Connection list
        this.connectionList = page.locator('[data-testid="settings-connection-list"]');
        this.connectionItems = page.locator('[data-testid="settings-connection-item"]');
        this.addConnectionBtn = page.getByRole('button', { name: '+ Add Connection' });
        this.addSessionTypeSelect = page.locator('[data-testid="add-connection-session-type"]');
        this.sessionBadge = page.locator('[data-testid="connection-session-badge"]');
        this.reauthButton = page.locator('button[title="Re-authorize"]');

        // Edit modal
        this.editModal = page.locator('[data-testid="settings-edit-modal"]');
        this.editSessionTypeSelect = page.locator('[data-testid="edit-connection-session-type"]');
        this.editLabelInput = page.locator('[data-testid="settings-edit-label"]');
        this.editSaveBtn = page.locator('[data-testid="settings-edit-save-btn"]');
    }

    /**
     * Navigate to the Settings tab
     */
    async navigateTo(): Promise<void> {
        // Check if already on settings tab (must be visible, not just in DOM)
        const tabContent = this.page.locator('[data-testid="tab-content-settings"]');
        const isVisible = await tabContent.isVisible();
        if (isVisible) return;

        // Go home first if in a feature view
        const homeScreen = this.page.locator('[data-testid="home-screen"]');
        if (!(await homeScreen.isVisible())) {
            await this.slowClick(this.page.locator('[data-testid="waffle-btn"]'));
            await homeScreen.waitFor({ state: 'visible', timeout: 5000 });
        }
        await this.slowClick(this.page.locator('[data-testid="home-settings-btn"]'));
        await this.page.waitForSelector('[data-testid="tab-content-settings"]', { timeout: 5000 });
        await this.afterNavigation();
    }

    /**
     * Set the theme
     */
    async setTheme(theme: 'system' | 'light' | 'dark'): Promise<void> {
        let radio: Locator;
        switch (theme) {
            case 'system':
                radio = this.systemThemeRadio;
                break;
            case 'light':
                radio = this.lightThemeRadio;
                break;
            case 'dark':
                radio = this.darkThemeRadio;
                break;
        }

        await this.slowClick(radio);
    }

    /**
     * Get the currently selected theme
     */
    async getSelectedTheme(): Promise<'system' | 'light' | 'dark' | null> {
        if (await this.systemThemeRadio.isChecked()) return 'system';
        if (await this.lightThemeRadio.isChecked()) return 'light';
        if (await this.darkThemeRadio.isChecked()) return 'dark';
        return null;
    }

    /**
     * Open the add connection form
     */
    async openAddConnectionForm(): Promise<void> {
        await this.slowClick(this.addConnectionBtn);
        await this.addSessionTypeSelect.waitFor({ state: 'visible', timeout: 5000 });
    }

    /**
     * Open the edit modal for the first connection
     */
    async openEditConnectionModal(): Promise<void> {
        await this.slowClick(this.page.getByTitle('Edit', { exact: true }).first());
        await this.editSessionTypeSelect.waitFor({ state: 'visible', timeout: 5000 });
    }

    /**
     * Get the number of saved connections
     */
    async getConnectionCount(): Promise<number> {
        return await this.connectionItems.count();
    }

    /**
     * Get connection labels
     */
    async getConnectionLabels(): Promise<string[]> {
        return this.page.$$eval('[data-testid="settings-connection-label"]', labels =>
            labels.map(l => l.textContent?.trim() || '')
        );
    }

    /**
     * Click edit button for a connection by label
     */
    async editConnection(label: string): Promise<void> {
        const item = this.page.locator('[data-testid="settings-connection-item"]', {
            hasText: label,
        });
        await item.locator('[data-testid="settings-connection-edit"]').click();
        await this.editModal.waitFor({ state: 'visible', timeout: 5000 });
    }

    /**
     * Update connection label in edit modal
     */
    async updateConnectionLabel(newLabel: string): Promise<void> {
        await this.slowFill(this.editLabelInput, newLabel);
        await this.slowClick(this.editSaveBtn);
        await this.editModal.waitFor({ state: 'hidden', timeout: 5000 });
    }
}
