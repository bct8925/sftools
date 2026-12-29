/**
 * Extension Settings persistence
 *
 * Test IDs: S-E-001
 * - S-E-001: Changing the theme writes to the real chrome.storage.local and survives a reload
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
