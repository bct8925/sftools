/**
 * Extension Settings persistence
 *
 * Test IDs: S-E-001, S-E-002
 * - S-E-001: Changing the theme writes to the real chrome.storage.local and survives a reload
 * - S-E-002: A theme picked in one page recolors a second open page and moves its selector
 */

import { describe, it, expect } from 'vitest';
import { getExtensionContext, createPageObjects, openApp } from '../test-utils';

describe('S-E-001: Settings persist in real chrome.storage', () => {
    it('stores the theme and keeps it after reload', async () => {
        const { page, serviceWorker } = getExtensionContext();
        const { settingsTab } = createPageObjects(page);

        await openApp();
        await settingsTab.navigateTo();
        await settingsTab.setTheme('dark');

        await expect
            .poll(() =>
                serviceWorker.evaluate(
                    async () => (await chrome.storage.local.get('theme')).theme as string
                )
            )
            .toBe('dark');

        await page.reload();
        await page.waitForSelector('[data-testid="home-screen"]', { timeout: 10000 });
        expect(await page.locator('html').getAttribute('data-theme')).toBe('dark');
    });
});

describe('S-E-002: theme follows a change made in another page', () => {
    it('updates the page and the selector of the other page', async () => {
        // Setup
        const { page, context } = getExtensionContext();
        const { settingsTab } = createPageObjects(page);
        await openApp();
        await settingsTab.navigateTo();
        await settingsTab.setTheme('light');
        const otherPage = await context.newPage();
        const { settingsTab: otherSettingsTab } = createPageObjects(otherPage);
        await otherPage.goto(page.url());
        await otherSettingsTab.navigateTo();
        await expect.poll(() => otherSettingsTab.getSelectedTheme()).toBe('light');

        // Test
        await settingsTab.setTheme('dark');

        // Asserts
        await otherPage.waitForSelector('html[data-theme="dark"]');
        await expect.poll(() => otherSettingsTab.getSelectedTheme()).toBe('dark');
        await otherPage.close();
    });
});
