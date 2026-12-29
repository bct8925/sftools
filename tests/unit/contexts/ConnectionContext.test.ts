/**
 * Tests for src/contexts/ConnectionContext.tsx: the session check made when a page opens
 *
 * Test IDs: CC-U-001 through CC-U-007
 * - CC-U-001: Check waits for the proxy status and goes through proxyFetch when connected
 * - CC-U-002: Check waits for the proxy status and goes through extensionFetch when disconnected
 * - CC-U-003: Check goes through extensionFetch once the status lookup fails
 * - CC-U-004: A status lookup that never answers delays the check only up to the limit
 * - CC-U-005: Connections load without waiting for the proxy status
 * - CC-U-006: Check is still made in VS Code
 * - CC-U-007: Check is still made on a page without a host runtime
 */

import { createElement, type ReactNode } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';

const SESSION_CHECK_URL = expect.stringMatching(/\/services\/data\/v[\d.]+\/$/);
const OK_RESPONSE = { success: true, status: 200, data: '{}' };
// Comfortably past the limit in fetch.ts, without tying the tests to its exact value
const PAST_WAIT_LIMIT_MS = 10_000;

interface Message {
    type: string;
    url?: string;
}

describe('ConnectionContext session check on open', () => {
    const originalRuntime = chrome.runtime;
    const originalRuntimeId = chrome.runtime.id;
    let answerProxyInfo: (info: { success: boolean; connected: boolean }) => void;
    let failProxyInfo: (error: Error) => void;
    let sendMessage: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.useFakeTimers();
        // Reset modules so the proxy routing state starts fresh
        vi.resetModules();

        const proxyInfo = new Promise((resolve, reject) => {
            answerProxyInfo = resolve;
            failProxyInfo = reject;
        });
        sendMessage = vi.fn((message: Message) =>
            message.type === 'getProxyInfo' ? proxyInfo : Promise.resolve(OK_RESPONSE)
        );
        chrome.runtime.sendMessage.mockImplementation(sendMessage);
        // The mock default ID makes smartFetch use directFetch
        (chrome.runtime as { id: string }).id = 'real-extension-id';
        chrome._setStorageData({ connections: [createMockConnection({ id: 'test-conn' })] });
    });

    afterEach(() => {
        (chrome as { runtime: unknown }).runtime = originalRuntime;
        (chrome.runtime as { id: string }).id = originalRuntimeId;
        delete window.acquireVsCodeApi;
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Render the providers nested as in AppProviders and let the connections load */
    async function openPage() {
        const { ConnectionProvider, useConnection } =
            await import('../../../src/contexts/ConnectionContext');
        const { ProxyProvider } = await import('../../../src/contexts/ProxyContext');
        const wrapper = ({ children }: { children: ReactNode }) =>
            createElement(ConnectionProvider, null, createElement(ProxyProvider, null, children));

        const { result } = renderHook(() => useConnection(), { wrapper });
        await advance(0);
        return result;
    }

    async function advance(ms: number) {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(ms);
        });
    }

    function getRequests() {
        return sendMessage.mock.calls
            .map(([message]) => message as Message)
            .filter(message => message.type === 'fetch' || message.type === 'proxyFetch');
    }

    it('CC-U-001: goes through the proxy when the lookup says connected', async () => {
        // Test
        await openPage();
        const beforeStatus = getRequests();
        answerProxyInfo({ success: true, connected: true });
        await advance(0);

        // Asserts
        expect(beforeStatus).toEqual([]);
        expect(getRequests()).toEqual([
            expect.objectContaining({ type: 'proxyFetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-002: goes through the extension when the lookup says disconnected', async () => {
        // Test
        await openPage();
        const beforeStatus = getRequests();
        answerProxyInfo({ success: true, connected: false });
        await advance(0);

        // Asserts
        expect(beforeStatus).toEqual([]);
        expect(getRequests()).toEqual([
            expect.objectContaining({ type: 'fetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-003: goes through the extension when the lookup fails', async () => {
        // Test
        await openPage();
        const beforeStatus = getRequests();
        failProxyInfo(new Error('Could not establish connection'));
        await advance(0);

        // Asserts
        expect(beforeStatus).toEqual([]);
        expect(getRequests()).toEqual([
            expect.objectContaining({ type: 'fetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-004: is made after a limit when the lookup never answers', async () => {
        // Test
        await openPage();
        const beforeLimit = getRequests();
        await advance(PAST_WAIT_LIMIT_MS);

        // Asserts
        expect(beforeLimit).toEqual([]);
        expect(getRequests()).toEqual([
            expect.objectContaining({ type: 'fetch', url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-005: does not hold up loading connections', async () => {
        // Test
        const result = await openPage();

        // Asserts
        expect(result.current.isLoading).toBe(false);
        expect(result.current.activeConnection?.id).toBe('test-conn');
        expect(result.current.isAuthenticated).toBe(true);
    });

    it('CC-U-006: is made in VS Code', async () => {
        // Setup
        const requests: Message[] = [];
        const connections = [createMockConnection({ id: 'test-conn' })];
        const results: Record<string, unknown> = {
            'storage:get': { connections },
            getProxyInfo: { success: true, connected: true, httpPort: null, version: 'built-in' },
            fetch: OK_RESPONSE,
        };
        window.acquireVsCodeApi = () => ({
            postMessage: (envelope: unknown) => {
                const { id, message } = envelope as { id: number; message: Message };
                requests.push(message);
                const data = { kind: 'response', id, result: results[message.type] };
                queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', { data })));
            },
        });

        // Test
        await openPage();

        // Asserts
        expect(requests.filter(({ type }) => type === 'fetch')).toEqual([
            expect.objectContaining({ url: SESSION_CHECK_URL }),
        ]);
    });

    it('CC-U-007: is made on a page without a host runtime', async () => {
        // Setup
        const pageFetch = vi.fn().mockResolvedValue(new Response('{}', { status: 200 }));
        vi.stubGlobal('fetch', pageFetch);
        (chrome as { runtime: unknown }).runtime = undefined;

        // Test
        await openPage();

        // Asserts
        expect(pageFetch).toHaveBeenCalledTimes(1);
        expect(pageFetch).toHaveBeenCalledWith(SESSION_CHECK_URL, expect.anything());
    });
});
