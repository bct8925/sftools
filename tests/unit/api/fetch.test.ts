/**
 * Tests for src/api/fetch.ts. The choice between the proxy and the direct route is the
 * service worker's: see tests/unit/background.
 *
 * Test IDs: FE-U-003 through FE-U-035
 * - FE-U-003: smartFetch() - Sends one fetch message to the host
 * - FE-U-013, FE-U-022, FE-U-024: Auth expiration handling
 * - FE-U-014 through FE-U-018, FE-U-021, FE-U-025: directFetch (headless test mode)
 * - FE-U-032: smartFetch() - Asks the extension host in VS Code
 * - FE-U-034: smartFetch() - Keeps the connection the request was made for
 * - FE-U-035: smartFetch() - No answer from the service worker is not retried
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createMockConnection } from '../mocks/salesforce.js';

// We need to reimport both auth and fetch modules after reset to ensure
// they share the same module instance
let fetchModule;
let authModule;

describe('fetch', () => {
    beforeEach(async () => {
        vi.resetModules();

        // Reimport both modules so they share the same auth state
        authModule = await import('../../../src/auth/auth.js');
        fetchModule = await import('../../../src/api/fetch.js');

        // Clear active connection
        authModule.setActiveConnection(null);
    });

    describe('smartFetch through the host', () => {
        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'first-conn' }));
            (chrome.runtime as { id: string }).id = 'real-extension-id-abc123';
            chrome.runtime.sendMessage.mockResolvedValue({ success: true, status: 200 });
        });

        afterEach(() => {
            (chrome.runtime as { id: string }).id = 'test-extension-id';
            delete window.acquireVsCodeApi;
        });

        it('FE-U-003: sends one fetch message and leaves the route to the host', async () => {
            const result = await fetchModule.smartFetch('https://api.salesforce.com/test', {
                method: 'POST',
                body: '{"test": true}',
            });

            expect(chrome.runtime.sendMessage.mock.calls).toEqual([
                [
                    {
                        type: 'fetch',
                        url: 'https://api.salesforce.com/test',
                        options: { method: 'POST', body: '{"test": true}' },
                        connectionId: 'first-conn',
                    },
                ],
            ]);
            expect(result).toEqual({ success: true, status: 200 });
        });

        it('FE-U-034: keeps the connection the request was made for', async () => {
            const request = fetchModule.smartFetch('https://api.salesforce.com/test');
            authModule.setActiveConnection(createMockConnection({ id: 'second-conn' }));
            await request;

            expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
                expect.objectContaining({ connectionId: 'first-conn' })
            );
        });

        it('FE-U-035: reports a lost service worker as maybe sent', async () => {
            chrome.runtime.sendMessage.mockRejectedValueOnce(new Error('message channel closed'));

            const result = await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(result).toEqual({
                success: false,
                status: 0,
                maybeSent: true,
                error: expect.stringContaining('may have gone through'),
            });
            expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
        });

        it('FE-U-032: asks the extension host in VS Code', async () => {
            const postMessage = vi.fn();
            window.acquireVsCodeApi = () => ({ postMessage });
            vi.resetModules();
            const { smartFetch } = await import('../../../src/api/fetch.js');

            smartFetch('https://api.salesforce.com/test');

            expect(postMessage).toHaveBeenCalledWith(
                expect.objectContaining({ message: expect.objectContaining({ type: 'fetch' }) })
            );
        });
    });

    describe('auth expiration handling', () => {
        beforeEach(() => {
            authModule.setActiveConnection(createMockConnection({ id: 'active-conn' }));
            (chrome.runtime as { id: string }).id = 'real-extension-id-abc123';
        });

        afterEach(() => {
            (chrome.runtime as { id: string }).id = 'test-extension-id';
        });

        it('FE-U-013: triggers auth expired when response has authExpired flag', async () => {
            const callback = vi.fn();
            authModule.onAuthExpired(callback);

            chrome.runtime.sendMessage.mockResolvedValueOnce({
                ok: false,
                authExpired: true,
                error: 'Session expired',
            });

            await fetchModule.smartFetch('https://api.salesforce.com/test');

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

            await fetchModule.smartFetch('https://api.salesforce.com/test');

            expect(callback).toHaveBeenCalledWith('response-conn-id', undefined);
        });

        it('FE-U-024: triggers auth expired with active connectionId when no connectionId available', async () => {
            const callback = vi.fn();
            authModule.onAuthExpired(callback);

            chrome.runtime.sendMessage.mockResolvedValueOnce({
                ok: false,
                authExpired: true,
                error: 'Session expired',
            });

            await fetchModule.smartFetch('https://api.salesforce.com/test');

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
});
