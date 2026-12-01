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
 * Test Events tab with DPoP sessions, which the streaming APIs reject
 *
 * Test IDs: E-F-015, E-F-016
 * - E-F-015: DPoP connection shows the unsupported notice and disables Subscribe
 * - E-F-016: Bearer connection shows no notice
 */
describe('Events DPoP Sessions', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.usePreset(EventsChannelsScenario);
        await setupMocks(router);
    });

    it('E-F-015: DPoP connection shows notice and disables Subscribe', async () => {
        // Setup
        const { page } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await navigateToExtension();
        await patchMockConnection({ tokenType: 'DPoP' });

        // Test
        await eventsTab.navigateTo();
        await eventsTab.selectChannel('/event/Order_Event__e');

        // Asserts
        await eventsTab.streamingUnsupportedNotice.waitFor({ state: 'visible' });
        expect(await eventsTab.subscribeBtn.isDisabled()).toBe(true);
    });

    it('E-F-016: Bearer connection shows no notice', async () => {
        // Setup
        const { page } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await navigateToExtension();

        // Test
        await eventsTab.navigateTo();
        await eventsTab.selectChannel('/event/Order_Event__e');

        // Asserts
        expect(await eventsTab.streamingUnsupportedNotice.isVisible()).toBe(false);
    });
});
