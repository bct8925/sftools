import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    patchMockConnection,
    MockRouter,
} from '../../test-utils';

/**
 * Test how Debug Logs watching behaves with and without live updates
 *
 * Test IDs: U-DL-F-007 through U-DL-F-011
 * - U-DL-F-007: A dropped stream keeps watching and says live updates stopped
 * - U-DL-F-008: A refused subscribe leaves Refresh working
 * - U-DL-F-009: A Proxy reconnect resubscribes, clears the notice and refreshes once
 * - U-DL-F-010: Watching without the Proxy uses Refresh only
 * - U-DL-F-011: A DPoP Session polls instead of subscribing
 */
describe('Debug Logs live updates', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.addRoute(
            /\/tooling\/query.*ApexLog.*StartTime/,
            {
                totalSize: 1,
                done: true,
                records: [
                    {
                        Id: '07lMOCKLOG00001',
                        LogUser: { Name: 'Test User' },
                        LogLength: 1024,
                        Operation: '/apex/executeAnonymous/',
                        Request: 'Api',
                        Status: 'Success',
                        StartTime: new Date().toISOString(),
                    },
                ],
            },
            'GET'
        );
        await setupMocks(router);
    });

    async function openDebugLogs() {
        const { page } = getTestContext();
        const { debugLogsTab } = createPageObjects(page);
        const logQueries: string[] = [];
        page.on('request', request => {
            if (request.url().includes('ApexLog')) logQueries.push(request.url());
        });
        await navigateToExtension();
        await debugLogsTab.navigateTo();
        const notice = page.locator('[data-testid="debug-logs-stream-notice"]');
        return { page, debugLogsTab, notice, logQueries };
    }

    function countSubscribes() {
        return getTestContext().page.evaluate(
            () => window.__chromeMock!.sentMessages.filter(m => m.type === 'subscribe').length
        );
    }

    function waitForSubscribes(count: number) {
        return getTestContext().page.waitForFunction(
            expected =>
                window.__chromeMock!.sentMessages.filter(m => m.type === 'subscribe').length ===
                expected,
            count
        );
    }

    it('U-DL-F-007: keeps watching and says so when the stream drops', async () => {
        // Setup
        const { page, debugLogsTab, notice } = await openDebugLogs();
        await debugLogsTab.startWatching();
        await waitForSubscribes(1);
        await debugLogsTab.refreshLogs();

        // Test
        await page.evaluate(() =>
            window.__chromeMock!.triggerMessage({ type: 'streamEnd', subscriptionId: 'sub-1' })
        );

        // Asserts
        await notice.waitFor({ timeout: 3000 });
        expect(await notice.textContent()).toContain('Stream ended by server');
        expect(await notice.textContent()).toContain('Refresh still gets new logs');
        expect(await debugLogsTab.isWatching()).toBe(true);
        expect(await debugLogsTab.getLogCount()).toBe(1);
        expect(await countSubscribes()).toBe(1);

        // Stop then Watch clears the notice and subscribes again
        await debugLogsTab.stopWatching();
        expect(await notice.isVisible()).toBe(false);
        await debugLogsTab.startWatching();
        await waitForSubscribes(2);
    });

    it('U-DL-F-008: leaves Refresh working when the subscribe is refused', async () => {
        // Setup
        const { page, debugLogsTab, notice } = await openDebugLogs();
        await page.evaluate(() => (window.__testSubscribeError = 'Channel not allowed'));

        // Test
        await debugLogsTab.startWatching();
        await notice.waitFor({ timeout: 3000 });
        await debugLogsTab.refreshLogs();

        // Asserts
        expect(await notice.textContent()).toContain('Channel not allowed');
        expect(await debugLogsTab.isWatching()).toBe(true);
        expect(await debugLogsTab.getLogCount()).toBe(1);
        expect(await countSubscribes()).toBe(1);
    });

    it('U-DL-F-009: resubscribes and catches up when the Proxy reconnects', async () => {
        // Setup
        const { page, debugLogsTab, notice, logQueries } = await openDebugLogs();
        const { settingsTab } = createPageObjects(page);
        await page.evaluate(() => window.__chromeMock!.setStorage({ proxyEnabled: true }));
        await debugLogsTab.startWatching();
        await waitForSubscribes(1);
        await settingsTab.navigateTo();
        const proxyToggle = page.getByLabel('Enable Local Proxy');

        // Test
        await proxyToggle.uncheck();
        await debugLogsTab.navigateTo();
        await notice.waitFor({ timeout: 3000 });
        expect(await notice.textContent()).toContain('Proxy disconnected');
        expect(logQueries).toHaveLength(0);

        await page.evaluate(() => window.__chromeMock!.setProxyConnected(true));
        await settingsTab.navigateTo();
        await proxyToggle.check();
        await debugLogsTab.navigateTo();

        // Asserts
        await waitForSubscribes(2);
        await notice.waitFor({ state: 'hidden', timeout: 3000 });
        await page.waitForTimeout(500);
        expect(logQueries).toHaveLength(1);
        expect(await debugLogsTab.getLogCount()).toBe(1);
    });

    it('U-DL-F-010: watches without the Proxy using Refresh only', async () => {
        // Setup
        const { page } = getTestContext();
        await page.addInitScript(() => (window.__testProxyConnected = false));
        const { debugLogsTab, notice } = await openDebugLogs();

        // Test
        await debugLogsTab.startWatching();
        await debugLogsTab.refreshLogs();

        // Asserts
        expect(await debugLogsTab.getLogCount()).toBe(1);
        expect(await countSubscribes()).toBe(0);
        expect(await notice.isVisible()).toBe(false);
    });

    it('U-DL-F-011: polls instead of subscribing on a DPoP Session', async () => {
        // Setup
        const { debugLogsTab, notice, logQueries } = await openDebugLogs();
        await patchMockConnection({ tokenType: 'DPoP' });

        // Test
        await debugLogsTab.startWatching();
        await expect.poll(() => logQueries.length, { timeout: 15000 }).toBeGreaterThan(0);

        // Asserts
        expect(await countSubscribes()).toBe(0);
        expect(await notice.isVisible()).toBe(false);
    });
});
