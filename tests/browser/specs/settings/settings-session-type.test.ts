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
 * Test session type (DPoP or Bearer) in Settings connections
 *
 * Test IDs: S-F-004 through S-F-008
 * - S-F-004: Add connection form defaults session type to DPoP and offers Bearer
 * - S-F-005: Badge shows Bearer for a connection with no token type
 * - S-F-006: Badge shows DPoP for a DPoP connection
 * - S-F-007: Edit modal defaults session type to DPoP when none is saved
 * - S-F-008: Edit modal pre-selects the saved session type
 */
describe('Settings Session Type', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        await setupMocks(router);
    });

    it('S-F-004: add connection form defaults to DPoP and offers Bearer', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await settingsTab.navigateTo();

        // Test
        await settingsTab.openAddConnectionForm();

        // Asserts
        expect(await settingsTab.addSessionTypeSelect.inputValue()).toBe('DPoP');
        const options = await settingsTab.addSessionTypeSelect
            .locator('option')
            .evaluateAll(els => els.map(el => (el as HTMLOptionElement).value));
        expect(options).toEqual(['DPoP', 'Bearer']);
    });

    it('S-F-005: badge shows Bearer for a connection with no token type', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();

        // Test
        await settingsTab.navigateTo();

        // Asserts
        expect(await settingsTab.sessionBadge.textContent()).toBe('Bearer');
    });

    it('S-F-006: badge shows DPoP for a DPoP connection', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await patchMockConnection({ tokenType: 'DPoP' });

        // Test
        await settingsTab.navigateTo();

        // Asserts
        await expect.poll(() => settingsTab.sessionBadge.textContent()).toBe('DPoP');
    });

    it('S-F-007: edit modal defaults session type to DPoP when none is saved', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await settingsTab.navigateTo();

        // Test
        await settingsTab.openEditConnectionModal();

        // Asserts
        expect(await settingsTab.editSessionTypeSelect.inputValue()).toBe('DPoP');
    });

    it('S-F-008: edit modal pre-selects the saved session type', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await patchMockConnection({ sessionType: 'Bearer' });
        await settingsTab.navigateTo();

        // Test
        await settingsTab.openEditConnectionModal();

        // Asserts
        await expect.poll(() => settingsTab.editSessionTypeSelect.inputValue()).toBe('Bearer');
    });
});
