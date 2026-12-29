/**
 * Extension App Shell & Service Worker
 *
 * Test IDs: X-E-001, X-E-002, X-E-003
 * - X-E-001: The service worker from the manifest starts and owns real chrome.* APIs
 * - X-E-002: The app page loads from chrome-extension:// and reads the connection from real storage
 * - X-E-003: Pages reach the service worker through real chrome.runtime messaging
 */

import { describe, it, expect } from 'vitest';
import { getExtensionContext, openApp, extensionUrl } from '../test-utils';

describe('Extension app shell and service worker (X-E-001..003)', () => {
    it('X-E-001: starts the background service worker from the manifest', async () => {
        const { serviceWorker, extensionId } = getExtensionContext();

        expect(extensionId).toMatch(/^[a-p]{32}$/);
        expect(serviceWorker.url()).toBe(extensionUrl('dist/background.js'));

        const info = await serviceWorker.evaluate(async () => ({
            manifestName: chrome.runtime.getManifest().name,
            manifestVersion: chrome.runtime.getManifest().manifest_version,
            connections: ((await chrome.storage.local.get('connections')).connections ??
                []) as unknown[],
        }));
        expect(info.manifestName).toBe('sftools');
        expect(info.manifestVersion).toBe(3);
        expect(info.connections).toHaveLength(1);
    });

    it('X-E-002: loads the app page with the connection from chrome.storage', async () => {
        const { page, pageErrors } = getExtensionContext();

        await openApp();

        expect(await page.title()).toBe('sftools');
        // Tiles are only enabled when there is an active connection
        const queryTile = page.locator('[data-testid="tile-query"]');
        await expect(queryTile.isVisible()).resolves.toBe(true);
        await expect(queryTile.isDisabled()).resolves.toBe(false);

        // The page sees the real extension runtime, not the test mock
        const runtimeId = await page.evaluate(() => chrome.runtime.id);
        expect(runtimeId).toBe(getExtensionContext().extensionId);

        expect(pageErrors).toEqual([]);
    });

    it('X-E-003: answers runtime messages from extension pages', async () => {
        const { page } = getExtensionContext();

        await openApp();

        const response = await page.evaluate(() =>
            chrome.runtime.sendMessage({ type: 'checkProxyConnection' })
        );
        // No native host is installed in tests, so the proxy reports disconnected
        expect(response).toMatchObject({ success: true, connected: false });
    });
});
