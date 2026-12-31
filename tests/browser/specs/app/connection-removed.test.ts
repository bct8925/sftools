import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    setupMocks,
    navigateToExtension,
    setMockConnections,
    MockRouter,
} from '../../test-utils';
import type { SalesforceConnection } from '../../../../src/types/salesforce';

const sandbox: SalesforceConnection = {
    id: 'sandbox',
    label: 'Sandbox',
    instanceUrl: 'https://sandbox.my.salesforce.com',
    loginDomain: 'https://test.salesforce.com',
    accessToken: 'sandbox-token',
    refreshToken: null,
    clientId: null,
    createdAt: 1,
    lastUsedAt: 1,
};

/**
 * Test the app when another window removes its Active Connection
 *
 * Test IDs: CR-F-001
 * - CR-F-001: The page says so, stays disconnected, and connects to the org the user picks
 */
describe('ConnectionRemovedTest', () => {
    beforeEach(async () => {
        await setupMocks(new MockRouter());
    });

    it('CR-F-001: stays disconnected until the user picks an org', async () => {
        // Setup
        const { page } = getTestContext();
        await navigateToExtension();
        const selector = page.getByTestId('connection-selector-btn');
        await selector.getByText('Test Connection').waitFor();

        // Test
        await setMockConnections([sandbox]);
        await page.getByText('Test Connection was removed. Pick a connection.').waitFor();
        const isSignInShown = await page.getByText('Authorization Lost').isVisible();
        await page.getByRole('button', { name: 'OK' }).click();
        const disconnectedLabel = await selector.innerText();
        await selector.click();
        await page.getByTestId('connection-dropdown').getByText('Sandbox').click();
        await selector.getByText('Sandbox').waitFor();

        // Asserts
        expect(isSignInShown).toBe(false);
        expect(disconnectedLabel.trim()).toBe('Pick a connection');
    });
});
