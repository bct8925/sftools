import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    addMockConnection,
    switchConnection,
    MockRouter,
} from '../../test-utils';
import { EventsChannelsScenario } from '../../../shared/mocks/mock-scenarios.js';

const ORDER = '/event/Order_Event__e';
const NOTIFICATION = '/event/Notification_Event__e';
const PUSH_TOPIC = '/topic/AccountUpdates';

const FIRST_LABEL = 'Test Connection';
const SECOND = {
    id: 'second-connection',
    label: 'Second Org',
    instanceUrl: 'https://second.salesforce.com',
};

/** Long enough for a (wrong) restore to have happened */
const SETTLE_MS = 500;

/**
 * Test that the Events tab remembers the last channel of each connection
 *
 * Test IDs: E-F-017 to E-F-022
 * - E-F-017: Opening the tab selects the saved channel without subscribing
 * - E-F-018: Each connection keeps its own channel
 * - E-F-019: A saved channel the org no longer offers is not selected
 * - E-F-020: A connection with nothing saved has no channel selected
 * - E-F-021: A slow response for the previous connection changes nothing after a switch
 * - E-F-022: A connection update (e.g. token refresh) keeps the selected channel
 */
describe('Events Saved Channel', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.usePreset(EventsChannelsScenario);
        await setupMocks(router);
        await navigateToExtension();
    });

    /** Save a channel as an earlier session would have */
    async function seedChannel(connectionId: string, channel: string): Promise<void> {
        const { page } = getTestContext();
        await page.evaluate(items => window.__chromeMock!.setStorage(items), {
            [`eventChannel_${connectionId}`]: channel,
        });
    }

    async function getSavedChannel(connectionId: string): Promise<unknown> {
        const { page } = getTestContext();
        return page.evaluate(
            key => window.__chromeMock!.getStorage()[key],
            `eventChannel_${connectionId}`
        );
    }

    it('E-F-017: selects the saved channel on open without subscribing', async () => {
        // Setup
        const { page, salesforce } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await seedChannel(salesforce.getConnectionId(), NOTIFICATION);

        // Test
        await eventsTab.navigateTo();

        // Asserts
        await expect.poll(() => eventsTab.getSelectedChannel()).toBe(NOTIFICATION);
        await page.waitForTimeout(SETTLE_MS);
        expect(await eventsTab.subscribeBtn.getAttribute('title')).toBe('Subscribe');
        expect(await eventsTab.getEventCount()).toBe(0);
    });

    it('E-F-018: keeps a separate channel for each connection', async () => {
        // Setup
        const { page, salesforce } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await addMockConnection(SECOND);
        await eventsTab.navigateTo();

        // Test
        await eventsTab.selectChannel(ORDER);
        await switchConnection(SECOND.label);
        await expect.poll(() => eventsTab.getSelectedChannel()).toBe('');
        await eventsTab.selectChannel(PUSH_TOPIC);

        // Asserts
        expect(await getSavedChannel(salesforce.getConnectionId())).toBe(ORDER);
        expect(await getSavedChannel(SECOND.id)).toBe(PUSH_TOPIC);

        await switchConnection(FIRST_LABEL);
        await expect.poll(() => eventsTab.getSelectedChannel()).toBe(ORDER);
        await switchConnection(SECOND.label);
        await expect.poll(() => eventsTab.getSelectedChannel()).toBe(PUSH_TOPIC);
    });

    it('E-F-019: does not select a saved channel that no longer exists', async () => {
        // Setup
        const { page, salesforce } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await seedChannel(salesforce.getConnectionId(), '/event/Deleted_Event__e');

        // Test
        await eventsTab.navigateTo();
        await eventsTab.waitForChannelsLoaded();
        await page.waitForTimeout(SETTLE_MS);

        // Asserts
        expect(await eventsTab.getSelectedChannel()).toBe('');
        expect(await eventsTab.subscribeBtn.isDisabled()).toBe(true);
    });

    it('E-F-020: selects nothing when nothing is saved', async () => {
        // Setup
        const { page } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await seedChannel('another-connection', ORDER);

        // Test
        await eventsTab.navigateTo();
        await eventsTab.waitForChannelsLoaded();
        await page.waitForTimeout(SETTLE_MS);

        // Asserts
        expect(await eventsTab.getSelectedChannel()).toBe('');
    });

    it('E-F-021: ignores a slow response for the previous connection', async () => {
        // Setup: the first org answers only when released, with a channel only it has
        const { page, salesforce } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await addMockConnection(SECOND);
        await seedChannel(salesforce.getConnectionId(), '/event/First_Only__e');
        await seedChannel(SECOND.id, NOTIFICATION);

        let releaseFirstOrg = () => {};
        const firstOrgReleased = new Promise<void>(resolve => (releaseFirstOrg = resolve));
        await page.route(/test\.salesforce\.com\/.*\/tooling\/query/, async route => {
            await firstOrgReleased;
            await route.fulfill({
                json: {
                    records: [
                        {
                            DeveloperName: 'First_Only',
                            QualifiedApiName: 'First_Only__e',
                            Label: 'First Only',
                        },
                    ],
                },
            });
        });

        // Test
        const firstOrgRequested = page.waitForRequest(/test\.salesforce\.com\/.*\/tooling\/query/);
        await eventsTab.navigateTo();
        await firstOrgRequested;
        await switchConnection(SECOND.label);
        await expect.poll(() => eventsTab.getSelectedChannel()).toBe(NOTIFICATION);
        const firstOrgAnswered = page.waitForResponse(/test\.salesforce\.com\/.*\/tooling\/query/);
        releaseFirstOrg();
        await firstOrgAnswered;
        await page.waitForTimeout(SETTLE_MS);

        // Asserts
        expect(await eventsTab.getSelectedChannel()).toBe(NOTIFICATION);
        const options = await eventsTab.getChannelOptions();
        expect(options).toContain(ORDER);
        expect(options).not.toContain('/event/First_Only__e');
    });

    it('E-F-022: keeps the selected channel when the connection is updated', async () => {
        // Setup
        const { page, salesforce } = getTestContext();
        const { eventsTab } = createPageObjects(page);
        await eventsTab.navigateTo();
        await eventsTab.selectChannel(ORDER);
        // Another sftools window picked a different channel for the same connection
        await seedChannel(salesforce.getConnectionId(), NOTIFICATION);

        // Test
        await addMockConnection(SECOND);
        await page.waitForTimeout(SETTLE_MS);

        // Asserts
        expect(await eventsTab.getSelectedChannel()).toBe(ORDER);
    });
});
