/**
 * Extension Settings persistence
 *
 * Test IDs: S-E-001, S-E-002, S-E-003
 * - S-E-001: Changing the theme writes to the real chrome.storage.local and survives a reload
 * - S-E-002: A theme picked in one page recolors a second open page and moves its selector
 * - S-E-003: A Connection edit in a page waits for a lock the service worker holds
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

describe('S-E-003: pages and the service worker change Connections one at a time', () => {
    it('holds a page edit until the service worker releases the lock', async () => {
        // Setup: the service worker takes the lock the page writes under
        const { page, serviceWorker } = getExtensionContext();
        const { settingsTab } = createPageObjects(page);
        const getSavedLabel = () =>
            serviceWorker.evaluate(async () => {
                const { connections } = await chrome.storage.local.get(['connections']);
                return (connections as { label: string }[])[0].label;
            });
        const countWaiting = () =>
            serviceWorker.evaluate(async () => (await navigator.locks.query()).pending!.length);
        await openApp();
        await settingsTab.navigateTo();
        const labelBefore = await getSavedLabel();
        await serviceWorker.evaluate(
            () =>
                new Promise<void>(acquired => {
                    void navigator.locks.request('sftools:connections', () => {
                        acquired();
                        return new Promise<void>(release =>
                            Object.assign(globalThis, { releaseConnections: release })
                        );
                    });
                })
        );

        // Test
        await settingsTab.openEditConnectionModal();
        // The Label field, the modal's first
        await page.locator('input.input[type="text"]:visible').first().fill('Renamed');
        await settingsTab.editSaveBtn.click();

        // Asserts
        await expect.poll(countWaiting).toBe(1);
        expect(await getSavedLabel()).toBe(labelBefore);
        await serviceWorker.evaluate(() =>
            (globalThis as unknown as { releaseConnections: () => void }).releaseConnections()
        );
        await expect.poll(getSavedLabel).toBe('Renamed');
    });
});
