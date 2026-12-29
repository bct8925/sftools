/**
 * Live extension tests: the real extension against a real org (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-001 .. X-L-004
 * - X-L-001: The app loads with the stored real connection and shows the org in the header
 * - X-L-002: A SOQL query returns real rows from the org
 * - X-L-003: The record viewer opens an Account the test created (deleted afterwards)
 * - X-L-004: A REST API call (GET /limits) returns the org's limits
 *
 * Changes in the org: creates one Account named "sftools live <timestamp>" and deletes it in
 * afterAll (SalesforceClient.cleanupAll), also when the test fails.
 */

import { describe, it, expect } from 'vitest';
import type { Request } from 'playwright';
import { getExtensionContext, createPageObjects, openApp, openRecord } from '../test-utils';

describe('Extension live mode against the primary org (X-L-001..004)', () => {
    it('X-L-001: loads the app and shows the org', async () => {
        const { page, pageErrors, liveOrgs } = getExtensionContext();
        const org = liveOrgs!.primary;

        await openApp();

        const selector = page.locator('[data-testid="connection-selector-btn"]');
        await selector.waitFor({ state: 'visible', timeout: 10000 });
        expect((await selector.textContent())?.trim()).toBe(org.label);
        expect(await page.locator('[data-testid="tile-query"]').isDisabled()).toBe(false);
        expect(pageErrors).toEqual([]);
    });

    it('X-L-002: runs a SOQL query that returns real rows', async () => {
        const { page, context, salesforce, liveOrgs } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        const soql = 'SELECT Id, Name FROM User WHERE IsActive = true ORDER BY Name LIMIT 5';
        const expected = await salesforce.query<{ Id: string }>(soql);
        expect(expected.length).toBeGreaterThan(0);

        const requests: Request[] = [];
        const onRequest = (request: Request) => {
            if (request.url().includes('/query')) requests.push(request);
        };
        context.on('request', onRequest);
        try {
            await openApp();
            await queryTab.navigateTo();
            await queryTab.executeQuery(soql);
        } finally {
            context.off('request', onRequest);
        }

        const status = await queryTab.getStatus();
        expect(status.type, status.text).toBe('success');
        expect(await queryTab.getResultsCount()).toBe(expected.length);
        const table = page.locator('[data-testid="query-results"] table');
        expect(await table.textContent()).toContain(expected[0].Id.substring(0, 15));

        // Fetched by the service worker, straight from the org's instance
        const query = requests.find(r => r.url().startsWith(liveOrgs!.primary.instanceUrl));
        expect(query, 'no query request reached the org').toBeDefined();
        expect(query!.serviceWorker()).not.toBeNull();
    });

    it('X-L-003: opens a record the test created in the record viewer', async () => {
        const { page, salesforce, pageErrors } = getExtensionContext();
        const { recordPage } = createPageObjects(page);
        const name = `sftools live ${Date.now()}`;
        // Tracked by SalesforceClient; deleted in setup.ts afterAll
        const accountId = await salesforce
            .createAccount(name, { Phone: '555-0100' })
            .catch((error: Error) => {
                if (/storage limit exceeded/i.test(error.message)) {
                    throw new Error(
                        `${error.message}: the org's data storage is full, so the test can't create ` +
                            'its Account. Free storage in the org (Setup > Storage Usage) and rerun.'
                    );
                }
                throw error;
            });

        await openRecord('Account', accountId);
        await recordPage.waitForLoad();

        expect(await recordPage.getObjectName()).toContain('Account');
        expect(await recordPage.getRecordId()).toContain(accountId);
        expect(await recordPage.getFieldValue('Name')).toBe(name);
        expect(await recordPage.getFieldValue('Phone')).toBe('555-0100');
        expect(await recordPage.isFieldEditable('Id')).toBe(false);
        expect(pageErrors).toEqual([]);
    });

    it('X-L-004: sends a REST API request and shows the response', async () => {
        const { page } = getExtensionContext();
        const { restApiTab } = createPageObjects(page);

        await openApp();
        await restApiTab.navigateTo();
        await restApiTab.setEndpoint('/services/data/v62.0/limits');
        await restApiTab.setMethod('GET');
        await restApiTab.send();

        const status = await restApiTab.getStatus();
        expect(status.type, status.text).toBe('success');
        const response = JSON.parse(await restApiTab.getResponse());
        expect(response.DailyApiRequests.Max).toBeGreaterThan(0);
    });
});
