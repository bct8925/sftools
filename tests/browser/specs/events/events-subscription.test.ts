import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    patchMockConnection,
    MockRouter,
} from '../../test-utils';
import { EventsChannelsScenario } from '../../../shared/mocks/mock-scenarios.js';

/**
 * Test how long an Events Subscription lasts
 *
 * Test IDs: E-F-017, E-F-018
 * - E-F-017: A change to the saved Connections keeps the Subscription and its events
 * - E-F-018: A dropped stream is reported and Subscribe is available again
 */
describe('Events Subscription lifecycle', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.usePreset(EventsChannelsScenario);
        await setupMocks(router);
    });

    async function subscribeToOrders() {
        const { page } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await navigateToExtension();
        await eventsTab.navigateTo();
        await eventsTab.selectChannel('/event/Order_Event__e');
        await eventsTab.subscribe();
        await page.locator('[data-testid="event-table"]').waitFor({ state: 'visible' });
        return { page, eventsTab };
    }

    it('E-F-017: keeps the Subscription when saved Connections change', async () => {
        // Setup
        const { page, eventsTab } = await subscribeToOrders();

        // Test
        await patchMockConnection({ sessionType: 'Bearer' });
        await page.waitForTimeout(500);

        // Asserts
        expect(await eventsTab.subscribeBtn.getAttribute('title')).toBe('Unsubscribe');
        expect(await eventsTab.getEventCount()).toBe(1);
        const unsubscribes = await page.evaluate(
            () => window.__chromeMock!.sentMessages.filter(m => m.type === 'unsubscribe').length
        );
        expect(unsubscribes).toBe(0);
    });

    it('E-F-018: reports a dropped stream and offers Subscribe again', async () => {
        // Setup
        const { page, eventsTab } = await subscribeToOrders();

        // Test
        await page.evaluate(() =>
            window.__chromeMock!.triggerMessage({
                type: 'streamError',
                subscriptionId: 'sub-1',
                error: 'Connection reset',
            })
        );

        // Asserts
        await page
            .locator('[data-testid="event-subscribe-btn"][title="Subscribe"]')
            .waitFor({ timeout: 3000 });
        expect(await eventsTab.getEventCount()).toBe(2);
    });
});
