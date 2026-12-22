/**
 * Tests for the session check in src/contexts/ConnectionContext.tsx
 *
 * Test IDs: CC-U-001 through CC-U-007
 * - CC-U-001: Session check waits for the proxy lookup, then goes through the proxy
 * - CC-U-002: Session check goes through the extension when the proxy is disconnected
 * - CC-U-003: Session check goes through the extension when the lookup fails
 * - CC-U-004: Session check is still made when the lookup never answers
 * - CC-U-005: Session check is made on a page without a host runtime
 * - CC-U-006: Session check is made in VS Code
 * - CC-U-007: No session check when the active connection is cleared during the wait
 */

import { createElement, type ReactNode } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { STORAGE_GET } from '../../../src/platform/protocol';
import { chromeMock } from '../mocks/chrome';
import { createMockConnection } from '../mocks/salesforce';

interface HostRequest {
    type: string;
    url?: string;
}

interface ProxyLookup {
    promise: Promise<unknown>;
    resolve: (response: unknown) => void;
    reject: (error: Error) => void;
}

const SESSION_CHECK_URL = expect.stringMatching(/\/services\/data\/v[\d.]+\/$/);
const OK_RESPONSE = { success: true, status: 200, data: '{}' };

function createProxyLookup(): ProxyLookup {
    let resolve!: ProxyLookup['resolve'];
    let reject!: ProxyLookup['reject'];
    const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
    });
    return { promise, resolve, reject };
}

describe('ConnectionContext session check', () => {
    const originalRuntime = chrome.runtime;
    const originalRuntimeId = chrome.runtime.id;
    const connection = createMockConnection({ id: 'test-conn' });

    let AppProviders: typeof import('../../../src/react/AppProviders').AppProviders;
    let useConnection: typeof import('../../../src/contexts/ConnectionContext').useConnection;
    let lookup: ProxyLookup;

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.stubGlobal('matchMedia', () => ({
            matches: false,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        }));

        // Reset modules so the first proxy status is pending again
        vi.resetModules();
        ({ AppProviders } = await import('../../../src/react/AppProviders'));
        ({ useConnection } = await import('../../../src/contexts/ConnectionContext'));

        // The mock's default id makes smartFetch use directFetch
        (chrome.runtime as { id: string }).id = 'real-extension-id';
        chromeMock._setStorageData({ connections: [connection] });

        lookup = createProxyLookup();
        chromeMock.runtime.sendMessage.mockImplementation((message: HostRequest) =>
            message.type === 'getProxyInfo' ? lookup.promise : Promise.resolve(OK_RESPONSE)
        );
    });

    afterEach(() => {
        (chrome as { runtime: typeof chrome.runtime }).runtime = originalRuntime;
        (chrome.runtime as { id: string }).id = originalRuntimeId;
        delete window.acquireVsCodeApi;
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Mount the real provider tree and let everything that is ready settle */
    async function openPage() {
        const wrapper = ({ children }: { children: ReactNode }) =>
            createElement(AppProviders, null, children);
        const { result } = renderHook(() => useConnection(), { wrapper });
        await flush();
        return result;
    }

    async function flush() {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
    }

    function getSessionChecks(): HostRequest[] {
        return chromeMock.runtime.sendMessage.mock.calls
            .map(([message]) => message as HostRequest)
            .filter(({ type }) => type === 'fetch' || type === 'proxyFetch');
    }

    it('CC-U-001: waits for the proxy lookup, then goes through the proxy', async () => {
        const result = await openPage();

        // Connections load without waiting for the lookup
        expect(result.current.isLoading).toBe(false);
        expect(result.current.activeConnection?.id).toBe('test-conn');
        expect(getSessionChecks()).toEqual([]);

        lookup.resolve({ success: true, connected: true, httpPort: 3000, version: '1.0.0' });
        await flush();

        expect(getSessionChecks()).toEqual([
            expect.objectContaining({ type: 'proxyFetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-002: goes through the extension when the proxy is disconnected', async () => {
        await openPage();
        expect(getSessionChecks()).toEqual([]);

        lookup.resolve({ success: true, connected: false });
        await flush();

        expect(getSessionChecks()).toEqual([
            expect.objectContaining({ type: 'fetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-003: goes through the extension when the lookup fails', async () => {
        await openPage();
        expect(getSessionChecks()).toEqual([]);

        lookup.reject(new Error('Could not establish connection'));
        await flush();

        expect(getSessionChecks()).toEqual([
            expect.objectContaining({ type: 'fetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-004: is still made when the lookup never answers', async () => {
        const result = await openPage();

        expect(result.current.isLoading).toBe(false);
        expect(getSessionChecks()).toEqual([]);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(5000);
        });

        expect(getSessionChecks()).toEqual([
            expect.objectContaining({ type: 'fetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-005: is made on a page without a host runtime', async () => {
        delete (chrome as { runtime?: typeof chrome.runtime }).runtime;
        const pageFetch = vi.fn().mockResolvedValue(new Response('{}'));
        vi.stubGlobal('fetch', pageFetch);

        // No timers advance, so this also proves the check doesn't wait for the limit
        await openPage();

        expect(pageFetch).toHaveBeenCalledTimes(1);
        expect(pageFetch).toHaveBeenCalledWith(SESSION_CHECK_URL, expect.anything());
    });

    it('CC-U-006: is made in VS Code', async () => {
        const hostRequests: HostRequest[] = [];
        const hostResults: Record<string, unknown> = {
            [STORAGE_GET]: { connections: [connection] },
            getProxyInfo: { success: true, connected: true, httpPort: null, version: 'built-in' },
            fetch: OK_RESPONSE,
        };
        window.acquireVsCodeApi = () => ({
            postMessage(envelope) {
                const { id, message } = envelope as { id: number; message: HostRequest };
                hostRequests.push(message);
                const data = { kind: 'response', id, result: hostResults[message.type] ?? {} };
                queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', { data })));
            },
        });

        await openPage();

        expect(hostRequests.filter(({ type }) => type === 'fetch')).toEqual([
            expect.objectContaining({ url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-007: is skipped when the active connection is cleared during the wait', async () => {
        const result = await openPage();

        await act(async () => {
            await result.current.setActiveConnection(null);
        });
        lookup.resolve({ success: true, connected: true });
        await flush();

        expect(getSessionChecks()).toEqual([]);
    });
});
