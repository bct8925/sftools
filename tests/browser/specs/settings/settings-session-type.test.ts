import { describe, it, beforeEach, expect } from 'vitest';
import type { Dialog } from 'playwright';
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
 * Test IDs: S-F-004 through S-F-011
 * - S-F-004: Add connection form defaults session type to DPoP and offers Bearer
 * - S-F-005: Badge shows Bearer for a connection with no token type
 * - S-F-006: Badge shows DPoP for a DPoP connection
 * - S-F-007: Edit modal defaults session type to DPoP when none is saved
 * - S-F-008: Edit modal pre-selects the saved session type
 * - S-F-009: Badge shows Legacy for a Bearer connection from a Legacy session
 * - S-F-010: A session type change that can't sign in keeps the Legacy session
 * - S-F-011: Re-authorize offers a Legacy sign-in when DPoP can't sign in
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
        expect(options).toEqual(['DPoP', 'Bearer', 'Legacy']);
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

    it('S-F-009: badge shows Legacy for a Bearer connection from a Legacy session', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await patchMockConnection({ tokenType: 'Bearer', sessionType: 'Legacy' });

        // Test
        await settingsTab.navigateTo();

        // Asserts
        await expect.poll(() => settingsTab.sessionBadge.textContent()).toBe('Legacy');
    });

    it("S-F-010: a session type change that can't sign in keeps the Legacy session", async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await patchMockConnection({ tokenType: 'Bearer', sessionType: 'Legacy' });
        // No proxy, and the mock has no site access: DPoP can't reach the token endpoint
        await page.evaluate(() => {
            window.__testProxyConnected = false;
        });
        const dialogs: string[] = [];
        const onDialog = async (dialog: Dialog) => {
            dialogs.push(dialog.message());
            // Confirm the re-authorization, decline the Legacy sign-in offer
            if (dialogs.length === 1) await dialog.accept();
            else await dialog.dismiss();
        };
        page.on('dialog', onDialog);
        await settingsTab.navigateTo();
        await settingsTab.openEditConnectionModal();

        try {
            // Test
            await settingsTab.editSessionTypeSelect.selectOption('DPoP');
            await settingsTab.editSaveBtn.click();

            // Asserts
            await expect.poll(() => dialogs.length).toBe(2);
            expect(dialogs[0]).toMatch(/Re-authorize now to switch to a DPoP session/);
            expect(dialogs[1]).toMatch(/Sign in with a Legacy session instead\?/);
            await expect.poll(() => settingsTab.sessionBadge.textContent()).toBe('Legacy');
            const sessionType = await page.evaluate(
                () =>
                    (window.__chromeMock!.getStorage().connections as { sessionType?: string }[])[0]
                        .sessionType
            );
            expect(sessionType).toBe('Legacy');
        } finally {
            page.off('dialog', onDialog);
        }
    });

    it('S-F-011: Re-authorize offers a Legacy sign-in when DPoP cannot sign in', async () => {
        // Setup
        const { page } = getTestContext();
        const { settingsTab } = createPageObjects(page);
        await navigateToExtension();
        await patchMockConnection({ tokenType: 'DPoP', sessionType: 'DPoP' });
        // No proxy, and the mock has no site access; record the sign-in tab instead of opening it
        await page.evaluate(() => {
            window.__testProxyConnected = false;
            const opened: string[] = [];
            (window as unknown as { __openedTabs: string[] }).__openedTabs = opened;
            (chrome as unknown as { tabs: unknown }).tabs = {
                create: ({ url }: { url: string }) => opened.push(url),
            };
        });
        const dialogs: string[] = [];
        const onDialog = async (dialog: Dialog) => {
            dialogs.push(dialog.message());
            await dialog.accept();
        };
        page.on('dialog', onDialog);
        await settingsTab.navigateTo();

        try {
            // Test
            await settingsTab.reauthButton.click();

            // Asserts
            await expect.poll(() => dialogs.length).toBe(1);
            expect(dialogs[0]).toMatch(/Sign in with a Legacy session instead\?/);
            const openedTabs = await page.evaluate(
                () => (window as unknown as { __openedTabs: string[] }).__openedTabs
            );
            expect(openedTabs).toHaveLength(1);
            // Legacy without the proxy: implicit flow, no DPoP binding
            expect(openedTabs[0]).toContain('response_type=token');
            expect(openedTabs[0]).not.toContain('dpop_jkt');
            const pendingAuth = await page.evaluate(
                () => window.__chromeMock!.getStorage().pendingAuth as { sessionType?: string }
            );
            expect(pendingAuth.sessionType).toBe('Legacy');
        } finally {
            page.off('dialog', onDialog);
        }
    });
});
