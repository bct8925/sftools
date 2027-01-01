/**
 * Extension Proxy Status
 *
 * Runs the real proxy as the native messaging host. No org is needed: a local server stands in
 * for Salesforce and tells the two routes apart by who called it.
 *
 * Test IDs: X-E-004
 * - X-E-004: Every open page follows the proxy as it connects and drops, and so do requests
 */

import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Page } from 'playwright';
import { getExtensionContext, openApp, extensionUrl } from '../test-utils';
import { getHostPidPath, installNativeHost } from '../live/native-host';

describe('Extension proxy status across pages (X-E-004)', () => {
    let server: Server;
    let serverUrl: string;
    let callers: string[];
    let otherPage: Page;

    beforeEach(async () => {
        callers = [];
        server = createServer((request, response) => {
            const isBrowser = request.headers['user-agent']?.includes('Chrome');
            callers.push(isBrowser ? 'direct' : 'proxy');
            response.writeHead(200, { 'Access-Control-Allow-Origin': '*' }).end('{}');
        });
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;

        const { context, extensionId, userDataDir } = getExtensionContext();
        installNativeHost(userDataDir, extensionId, 'real');
        otherPage = await context.newPage();
    });

    afterEach(async () => {
        const { page, userDataDir, extensionId } = getExtensionContext();
        await page.evaluate(() => chrome.runtime.sendMessage({ type: 'disconnectProxy' }));
        installNativeHost(userDataDir, extensionId, 'missing');
        await otherPage.close();
        server.close();
    });

    function sendRequest(page: Page): Promise<{ success: boolean }> {
        return page.evaluate(
            url => chrome.runtime.sendMessage({ type: 'fetch', url, options: {} }),
            serverUrl
        );
    }

    it('X-E-004: an open page follows a proxy connected elsewhere, then its loss', async () => {
        // Setup: one page is already open before the other connects the proxy
        const { page, userDataDir } = getExtensionContext();
        await openApp();
        await otherPage.goto(extensionUrl('dist/pages/app/app.html'));
        const eventsTile = page.locator('[data-testid="tile-events"]');
        expect(await eventsTile.isDisabled()).toBe(true);

        // Test: the other window connects
        await otherPage.evaluate(() => chrome.runtime.sendMessage({ type: 'connectProxy' }));
        await expect.poll(() => eventsTile.isDisabled()).toBe(false);
        await sendRequest(page);

        // Test: the proxy process dies
        process.kill(Number(readFileSync(getHostPidPath(userDataDir), 'utf8')));
        await expect.poll(() => eventsTile.isDisabled()).toBe(true);
        const response = await sendRequest(page);

        // Asserts
        expect(response.success).toBe(true);
        expect(callers).toEqual(['proxy', 'direct']);
        expect(getExtensionContext().pageErrors).toEqual([]);
    });
});
