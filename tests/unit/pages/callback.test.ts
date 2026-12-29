/**
 * Tests for src/pages/callback/callback.ts: the request made on a page without a ProxyProvider
 *
 * Test IDs: CB-U-001
 * - CB-U-001: The username lookup is not held up by the wait for the proxy status
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const INSTANCE_URL = 'https://test.my.salesforce.com';

describe('OAuth callback page', () => {
    const originalRuntimeId = chrome.runtime.id;

    beforeEach(() => {
        vi.useFakeTimers();
        // Reset modules so the page runs again and the proxy routing state starts fresh
        vi.resetModules();
        // The mock default ID makes smartFetch use directFetch
        (chrome.runtime as { id: string }).id = 'real-extension-id';
        document.body.innerHTML = '<div id="status"></div>';
    });

    afterEach(() => {
        document.body.innerHTML = '';
        window.history.replaceState(null, '', window.location.pathname);
        (chrome.runtime as { id: string }).id = originalRuntimeId;
        vi.useRealTimers();
    });

    it('CB-U-001: looks up the username without waiting for a proxy status', async () => {
        // Setup
        chrome._setStorageData({ pendingAuth: { state: 'test-state', loginDomain: INSTANCE_URL } });
        chrome.runtime.sendMessage.mockResolvedValue({
            success: true,
            status: 200,
            data: '{"preferred_username":"user@example.com"}',
        });
        const hash = new URLSearchParams({
            access_token: 'token',
            instance_url: INSTANCE_URL,
            state: 'test-state',
        });
        window.history.replaceState(null, '', `#${hash}`);

        // Test
        await import('../../../src/pages/callback/callback');
        await vi.advanceTimersByTimeAsync(0);

        // Asserts
        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'fetch',
                url: `${INSTANCE_URL}/services/oauth2/userinfo`,
            })
        );
        expect(document.getElementById('status')!.innerText).toContain('Connection saved');
    });
});
