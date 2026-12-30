import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    MockRouter,
} from '../../test-utils';

/**
 * Test what Debug Logs does when its Subscription drops
 *
 * Test ID: U-DL-F-007
 * - U-DL-F-007: A dropped stream stops watching, says why, and can be started again
 */
describe('Debug Logs Subscription lifecycle', () => {
    beforeEach(async () => {
        await setupMocks(new MockRouter());
    });

    it('U-DL-F-007: stops watching and says so when the stream drops', async () => {
        // Setup
        const { page } = getTestContext();
        const { debugLogsTab } = createPageObjects(page);
        await navigateToExtension();
        await debugLogsTab.navigateTo();
        await debugLogsTab.startWatching();
        await page.waitForFunction(() =>
            window.__chromeMock!.sentMessages.some(m => m.type === 'subscribe')
        );

        // Test
        await page.evaluate(() =>
            window.__chromeMock!.triggerMessage({
                type: 'streamEnd',
                subscriptionId: 'sub-1',
            })
        );

        // Asserts
        const notice = page.locator('[data-testid="debug-logs-stream-notice"]');
        await notice.waitFor({ timeout: 3000 });
        expect(await notice.textContent()).toContain('Stream ended by server');
        expect(await debugLogsTab.isWatching()).toBe(false);

        // Starting again clears the notice and opens a new Subscription
        await debugLogsTab.startWatching();
        expect(await notice.isVisible()).toBe(false);
        await page.waitForFunction(
            () => window.__chromeMock!.sentMessages.filter(m => m.type === 'subscribe').length === 2
        );
    });
});
