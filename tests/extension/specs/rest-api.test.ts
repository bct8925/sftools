/**
 * Extension REST API Tab
 *
 * Test IDs: R-E-001
 * - R-E-001: A REST request goes through the service worker and the response is shown
 */

import { describe, it, beforeEach, expect } from 'vitest';
import {
    getExtensionContext,
    createPageObjects,
    setupMocks,
    openApp,
    MockRouter,
} from '../test-utils';

describe('R-E-001: REST API through the real service worker', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onRestRequest('/limits$', 'GET', {
            status: 200,
            data: { DailyApiRequests: { Max: 15000, Remaining: 14999 } },
        });
        await setupMocks(router);
    });

    it('sends a GET request and shows the response', async () => {
        const { page } = getExtensionContext();
        const { restApiTab } = createPageObjects(page);

        await openApp();
        await restApiTab.navigateTo();
        await restApiTab.setEndpoint('/services/data/v62.0/limits');
        await restApiTab.setMethod('GET');
        await restApiTab.send();

        const status = await restApiTab.getStatus();
        expect(status.type).toBe('success');
        expect(await restApiTab.getResponse()).toContain('DailyApiRequests');
    });
});
