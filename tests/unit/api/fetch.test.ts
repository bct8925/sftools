/**
 * Tests for src/api/fetch.ts
 *
 * Test IDs: FE-U-003 through FE-U-024
 * - FE-U-003: extensionFetch() - Routes via background
 * - FE-U-004: proxyFetch() - Routes via proxy
 * - FE-U-005: smartFetch() - Uses proxy if connected
 * - FE-U-006: smartFetch() - Falls back to extension
 * - FE-U-010: extensionFetch() - Uses provided connectionId over active connection
 * - FE-U-011: extensionFetch() - Returns response from background
 * - FE-U-012: proxyFetch() - Returns response from background
 * - FE-U-013: Auth expiration handling - Triggers auth expired when response has authExpired flag
 * - FE-U-014 through FE-U-024: directFetch, auth expiration, proxy error handling
 * - FE-U-029 through FE-U-033: smartFetch() - Waits for the proxy status only while it is unknown
 * - FE-U-034 through FE-U-035: smartFetch() - A held request keeps the connection it was made for
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMockConnection } from '../mocks/salesforce.js';

// We need to reimport both auth and fetch modules after reset to ensure
// they share the same module instance
let fetchModule;
let authModule;

describe('fetch', () => {
    beforeEach(async () => {
        // Reset modules to clear PROXY_CONNECTED state
        vi.resetModules();

        // Reimport both modules so they share the same auth state
        authModule = await import('../../../src/auth/auth.js');
        fetchModule = await import('../../../src/api/fetch.js');

        // Clear active connection
        authModule.setActiveConnection(null);
    });

    describe('extensionFetch', () => {
        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'active-conn' }));
        });

        it('FE-U-003: sends fetch message to background', async () => {
            chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: {} });

            await fetchModule.extensionFetch('https://api.salesforce.com/test', { method: 'GET' });

            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
                type: 'fetch',
                url: 'https://api.salesforce.com/test',
                options: { method: 'GET' },
                connectionId: 'active-conn',
            });
        });

        it('FE-U-010: uses provided connectionId over active connection', async () => {
            chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: {} });

            await fetchModule.extensionFetch(
                'https://api.salesforce.com/test',
                {},
                'specific-conn'
            );

            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ connectionId: 'specific-conn' })
            );
        });

        it('FE-U-011: returns response from background', async () => {
            const mockResponse = { ok: true, status: 200, data: { records: [] } };
            chrome.runtime.sendMessage.mockResolvedValueOnce(mockResponse);

            const result = await fetchModule.extensionFetch('https://api.salesforce.com/test');

            expect(result).toEqual(mockResponse);
        });
    });

    describe('proxyFetch', () => {
        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'active-conn' }));
        });

        it('FE-U-004: sends proxyFetch message to background', async () => {
            chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: {} });

            await fetchModule.proxyFetch('https://api.salesforce.com/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{"test": true}',
            });

            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({
                type: 'proxyFetch',
                url: 'https://api.salesforce.com/test',
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{"test": true}',
                connectionId: 'active-conn',
            });
        });

        it('FE-U-012: returns response from background', async () => {
            const mockResponse = { ok: true, status: 200, data: { success: true } };
            chrome.runtime.sendMessage.mockResolvedValueOnce(mockResponse);

            const result = await fetchModule.proxyFetch('https://api.salesforce.com/test');

            expect(result).toEqual(mockResponse);
        });
    });

    describe('smartFetch', () => {
        const originalRuntimeId = 'test-extension-id';

        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'active-conn' }));
            // Override runtime.id to simulate real extension context
            // This makes isExtensionContext() return true so smartFetch uses extension/proxy fetch
            (chrome.runtime as { id: string }).id = 'real-extension-id-abc123';
        });

        afterEach(() => {
            // Restore original test extension ID
            (chrome.runtime as { id: string }).id = originalRuntimeId;
        });

        it('FE-U-006: uses extensionFetch when proxy is not connected', async () => {
            fetchModule.settleProxyStatus(false);
            chrome.runtime.sendMessage.mockResolvedValue({ ok: true, data: {} });

            await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'fetch' })
            );
        });

        it('FE-U-005: uses proxyFetch when proxy is connected', async () => {
            // Set proxy as connected
            fetchModule.setProxyConnected(true);

            // Then make a smartFetch call
            chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: {} });
            await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(
                expect.objectContaining({ type: 'proxyFetch' })
            );
        });

        it('FE-U-026: falls back to extensionFetch on proxy connection error', async () => {
            fetchModule.setProxyConnected(true);

            // proxyFetch returns a proxy connectivity error
            chrome.runtime.sendMessage.mockResolvedValueOnce({
                success: false,
                status: 0,
                error: 'Proxy not connected',
            });
            // extensionFetch returns success
            const extensionResponse = { ok: true, status: 200, data: {} };
            chrome.runtime.sendMessage.mockResolvedValueOnce(extensionResponse);

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            const calls = chrome.runtime.sendMessage.mock.calls;
            expect(calls[0][0]).toEqual(expect.objectContaining({ type: 'proxyFetch' }));
            expect(calls[1][0]).toEqual(expect.objectContaining({ type: 'fetch' }));
            expect(result).toEqual(extensionResponse);
        });

        it('FE-U-027: does not fall back for Salesforce API errors', async () => {
            fetchModule.setProxyConnected(true);

            const apiErrorResponse = { success: false, status: 400, error: 'MALFORMED_QUERY' };
            chrome.runtime.sendMessage.mockResolvedValueOnce(apiErrorResponse);

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            // Only one sendMessage call - no fallback
            expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'proxyFetch' })
            );
            expect(result.status).toBe(400);
        });

        it('FE-U-028: sets PROXY_CONNECTED false after fallback', async () => {
            fetchModule.setProxyConnected(true);

            // First call: proxyFetch fails with connection error, falls back to extensionFetch
            chrome.runtime.sendMessage.mockResolvedValueOnce({
                success: false,
                status: 0,
                error: 'Native host not connected',
            });
            chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: {} });

            await fetchModule.smartFetch('https://api.salesforce.com/test');

            chrome.runtime.sendMessage.mockClear();

            // Second call: should go directly to extensionFetch, not proxyFetch
            chrome.runtime.sendMessage.mockResolvedValueOnce({ ok: true, data: {} });
            await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type: 'fetch' })
            );
        });
    });

    describe('smartFetch before the proxy status is known', () => {
        const originalRuntimeId = chrome.runtime.id;
        // Comfortably past the limit in fetch.ts, without tying the tests to its exact value
        const PAST_WAIT_LIMIT_MS = 10_000;

        beforeEach(() => {
            vi.useFakeTimers();
            (chrome.runtime as { id: string }).id = 'real-extension-id-abc123';
            chrome.runtime.sendMessage.mockResolvedValue({ success: true, status: 200 });
        });

        afterEach(() => {
            (chrome.runtime as { id: string }).id = originalRuntimeId;
            delete window.acquireVsCodeApi;
            vi.unstubAllGlobals();
            vi.useRealTimers();
        });

        function getSentTypes() {
            return chrome.runtime.sendMessage.mock.calls.map(([message]) => message.type);
        }

        it('FE-U-029: holds requests until the status is known', async () => {
            // Test
            fetchModule.smartFetch('https://api.salesforce.com/one');
            fetchModule.smartFetch('https://api.salesforce.com/two');
            await vi.advanceTimersByTimeAsync(0);
            const beforeStatus = getSentTypes();
            fetchModule.settleProxyStatus(true);
            await vi.advanceTimersByTimeAsync(0);

            // Asserts
            expect(beforeStatus).toEqual([]);
            expect(getSentTypes()).toEqual(['proxyFetch', 'proxyFetch']);
        });

        it('FE-U-030: an unanswered status lookup delays only the first requests', async () => {
            // Setup
            fetchModule.smartFetch('https://api.salesforce.com/one');
            await vi.advanceTimersByTimeAsync(PAST_WAIT_LIMIT_MS);
            const afterLimit = getSentTypes();

            // Test
            fetchModule.smartFetch('https://api.salesforce.com/two');
            await vi.advanceTimersByTimeAsync(0);

            // Asserts
            expect(afterLimit).toEqual(['fetch']);
            expect(getSentTypes()).toEqual(['fetch', 'fetch']);
        });

        it('FE-U-031: does not wait once the status is known', async () => {
            // Setup
            fetchModule.settleProxyStatus(false);

            // Test
            fetchModule.smartFetch('https://api.salesforce.com/test');
            await vi.advanceTimersByTimeAsync(0);

            // Asserts
            expect(getSentTypes()).toEqual(['fetch']);
        });

        it('FE-U-032: does not wait in VS Code', async () => {
            // Setup
            const postMessage = vi.fn();
            window.acquireVsCodeApi = () => ({ postMessage });
            vi.resetModules();
            const { smartFetch } = await import('../../../src/api/fetch.js');

            // Test
            smartFetch('https://api.salesforce.com/test');
            await vi.advanceTimersByTimeAsync(0);

            // Asserts
            expect(postMessage).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.objectContaining({ type: 'fetch' }) })
            );
        });

        it('FE-U-033: does not wait in headless test mode', async () => {
            // Setup
            (chrome.runtime as { id: string }).id = originalRuntimeId;
            const pageFetch = vi.fn().mockResolvedValue(new Response('{}'));
            vi.stubGlobal('fetch', pageFetch);

            // Test
            fetchModule.smartFetch('https://api.salesforce.com/test');
            await vi.advanceTimersByTimeAsync(0);

            // Asserts
            expect(pageFetch).toHaveBeenCalledTimes(1);
        });
    });

    describe('smartFetch connection while a request is held', () => {
        const originalRuntimeId = chrome.runtime.id;

        beforeEach(() => {
            (chrome.runtime as { id: string }).id = 'real-extension-id-abc123';
            chrome.runtime.sendMessage.mockResolvedValue({ success: true, status: 200 });
        });

        afterEach(() => {
            (chrome.runtime as { id: string }).id = originalRuntimeId;
        });

        it.each([
            ['proxyFetch', true],
            ['fetch', false],
        ])('FE-U-034: %s keeps the connection it was made for', async (type, connected) => {
            // Setup
            authModule.setActiveConnection(createMockConnection({ id: 'first-conn' }));

            // Test
            const request = fetchModule.smartFetch('https://api.salesforce.com/test');
            authModule.setActiveConnection(createMockConnection({ id: 'second-conn' }));
            fetchModule.settleProxyStatus(connected);
            await request;

            // Asserts
            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ type, connectionId: 'first-conn' })
            );
        });

        it('FE-U-035: the retry after a proxy failure keeps it too', async () => {
            // Setup
            authModule.setActiveConnection(createMockConnection({ id: 'first-conn' }));
            fetchModule.settleProxyStatus(true);
            chrome.runtime.sendMessage.mockImplementationOnce(async () => {
                authModule.setActiveConnection(createMockConnection({ id: 'second-conn' }));
                return { success: false, status: 0, error: 'Proxy not connected' };
            });

            // Test
            await fetchModule.smartFetch('https://api.salesforce.com/test');

            // Asserts
            expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(
                expect.objectContaining({ type: 'fetch', connectionId: 'first-conn' })
            );
        });
    });

    describe('auth expiration handling', () => {
        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'active-conn' }));
        });

        it('FE-U-013: triggers auth expired when response has authExpired flag', async () => {
            const callback = vi.fn();
            authModule.onAuthExpired(callback);

            chrome.runtime.sendMessage.mockResolvedValueOnce({
                ok: false,
                authExpired: true,
                error: 'Session expired',
            });

            await fetchModule.extensionFetch('https://api.salesforce.com/test');

            expect(callback).toHaveBeenCalled();
        });

        it('FE-U-022: triggers auth expired with connectionId from response', async () => {
            const callback = vi.fn();
            authModule.onAuthExpired(callback);

            chrome.runtime.sendMessage.mockResolvedValueOnce({
                ok: false,
                authExpired: true,
                connectionId: 'response-conn-id',
                error: 'Session expired',
            });

            await fetchModule.extensionFetch('https://api.salesforce.com/test');

            expect(callback).toHaveBeenCalledWith('response-conn-id', undefined);
        });

        it('FE-U-023: triggers auth expired with provided connectionId when response lacks it', async () => {
            const callback = vi.fn();
            authModule.onAuthExpired(callback);

            chrome.runtime.sendMessage.mockResolvedValueOnce({
                ok: false,
                authExpired: true,
                error: 'Session expired',
            });

            await fetchModule.extensionFetch(
                'https://api.salesforce.com/test',
                {},
                'provided-conn-id'
            );

            expect(callback).toHaveBeenCalledWith('provided-conn-id', undefined);
        });

        it('FE-U-024: triggers auth expired with active connectionId when no connectionId available', async () => {
            const callback = vi.fn();
            authModule.onAuthExpired(callback);

            chrome.runtime.sendMessage.mockResolvedValueOnce({
                ok: false,
                authExpired: true,
                error: 'Session expired',
            });

            await fetchModule.extensionFetch('https://api.salesforce.com/test');

            // Uses active connection ID from getActiveConnectionId()
            expect(callback).toHaveBeenCalledWith('active-conn', undefined);
        });
    });

    describe('directFetch (headless test mode)', () => {
        const originalRuntimeId = 'test-extension-id';

        beforeEach(() => {
            // Set runtime.id to TEST_EXTENSION_ID to simulate headless test mode
            // This makes isExtensionContext() return false
            (chrome.runtime as { id: string }).id = 'test-extension-id';
        });

        afterEach(() => {
            // Restore original runtime.id
            (chrome.runtime as { id: string }).id = originalRuntimeId;
        });

        it('FE-U-021: uses directFetch when chrome is undefined', async () => {
            // Temporarily remove chrome object
            const originalChrome = global.chrome;
            (global as { chrome: unknown }).chrome = undefined;

            global.fetch = vi.fn().mockResolvedValueOnce({
                ok: true,
                status: 200,
                statusText: 'OK',
                text: async () => '{"success":true}',
                headers: new Headers(),
            });

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(result).toEqual({
                success: true,
                status: 200,
                statusText: 'OK',
                data: '{"success":true}',
                headers: {},
            });

            // Restore chrome object
            (global as { chrome: unknown }).chrome = originalChrome;
        });

        it('FE-U-014: uses directFetch when not in extension context (success)', async () => {
            global.fetch = vi.fn().mockResolvedValueOnce({
                ok: true,
                status: 200,
                statusText: 'OK',
                text: async () => '{"records":[]}',
                headers: new Headers(),
            });

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test', {
                method: 'GET',
            });

            expect(global.fetch).toHaveBeenCalledWith('https://api.salesforce.com/test', {
                method: 'GET',
                headers: undefined,
                body: undefined,
            });

            expect(result).toEqual({
                success: true,
                status: 200,
                statusText: 'OK',
                data: '{"records":[]}',
                headers: {},
            });
        });

        it('FE-U-015: uses directFetch when not in extension context (network error)', async () => {
            global.fetch = vi.fn().mockRejectedValueOnce(new Error('Network error'));

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(result).toEqual({
                success: false,
                status: 0,
                error: 'Network error',
            });
        });

        it('FE-U-016: uses directFetch with POST method and body', async () => {
            global.fetch = vi.fn().mockResolvedValueOnce({
                ok: true,
                status: 201,
                statusText: 'Created',
                text: async () => '{"id":"001xxx"}',
                headers: new Headers(),
            });

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{"name":"Test"}',
            });

            expect(global.fetch).toHaveBeenCalledWith('https://api.salesforce.com/test', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: '{"name":"Test"}',
            });

            expect(result).toEqual({
                success: true,
                status: 201,
                statusText: 'Created',
                data: '{"id":"001xxx"}',
                headers: {},
            });
        });

        it('FE-U-017: uses directFetch with HTTP error (non-ok response)', async () => {
            global.fetch = vi.fn().mockResolvedValueOnce({
                ok: false,
                status: 404,
                statusText: 'Not Found',
                text: async () => '{"error":"Resource not found"}',
                headers: new Headers(),
            });

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(result).toEqual({
                success: false,
                status: 404,
                statusText: 'Not Found',
                data: '{"error":"Resource not found"}',
                headers: {},
            });
        });

        it('FE-U-025: captures response headers in directFetch', async () => {
            const mockHeaders = new Headers({
                'Sforce-Locator': 'abc123',
                'Content-Type': 'text/csv',
            });

            global.fetch = vi.fn().mockResolvedValueOnce({
                ok: true,
                status: 200,
                statusText: 'OK',
                text: async () => 'Id\n001abc',
                headers: mockHeaders,
            });

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(result.headers).toEqual({
                'sforce-locator': 'abc123',
                'content-type': 'text/csv',
            });
        });

        it('FE-U-018: uses directFetch when fetch throws non-Error object', async () => {
            global.fetch = vi.fn().mockRejectedValueOnce('Unknown error');

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(result).toEqual({
                success: false,
                status: 0,
                error: 'Network error',
            });
        });
    });

    describe('proxyFetch error handling', () => {
        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'active-conn' }));
        });

        it('FE-U-019: throws error when chrome.runtime is not available', async () => {
            // Temporarily remove chrome.runtime
            const originalRuntime = chrome.runtime;
            (chrome as { runtime: unknown }).runtime = undefined;

            await expect(fetchModule.proxyFetch('https://api.salesforce.com/test')).rejects.toThrow(
                'Proxy fetch requires extension context'
            );

            // Restore chrome.runtime
            (chrome as { runtime: unknown }).runtime = originalRuntime;
        });
    });
});
