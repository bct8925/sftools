/**
 * Extension Query Tab
 *
 * Test IDs: Q-E-001
 * - Q-E-001: A SOQL query goes page -> service worker -> (mocked) Salesforce and shows results
 */

import { describe, it, beforeEach, expect } from 'vitest';
import type { Request } from 'playwright';
import {
    getExtensionContext,
    createPageObjects,
    setupMocks,
    openApp,
    MockRouter,
} from '../test-utils';

describe('Q-E-001: Query through the real service worker', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onQuery(
            /\/query/,
            [
                { Id: '001MOCKACCOUNT01', Name: 'Acme Corporation' },
                { Id: '001MOCKACCOUNT02', Name: 'Globex' },
            ],
            [
                { columnName: 'Id', displayName: 'Id', aggregate: false },
                { columnName: 'Name', displayName: 'Name', aggregate: false },
            ]
        );
        await setupMocks(router);
    });

    it('runs a query and shows results', async () => {
        const { page, context } = getExtensionContext();
        const { queryTab } = createPageObjects(page);

        const salesforceRequests: Request[] = [];
        const onRequest = (request: Request) => {
            if (request.url().includes('salesforce.com')) salesforceRequests.push(request);
        };
        context.on('request', onRequest);

        try {
            await openApp();
            await queryTab.navigateTo();
            await queryTab.executeQuery('SELECT Id, Name FROM Account LIMIT 10');

            const status = await queryTab.getStatus();
            expect(status.type).toBe('success');
            expect(await queryTab.getResultsCount()).toBe(2);

            const headers = await queryTab.getResultsHeaders();
            expect(headers).toContain('Id');
            expect(headers).toContain('Name');
        } finally {
            context.off('request', onRequest);
        }

        // The query was fetched by the service worker with the stored token,
        // not by the page
        const queryRequests = salesforceRequests.filter(r => r.url().includes('/query'));
        expect(queryRequests.length).toBeGreaterThan(0);
        for (const request of queryRequests) {
            expect(request.serviceWorker()).not.toBeNull();
            expect(request.headers()['authorization']).toBe('Bearer mock-access-token');
        }
    });
});
