/**
 * Tests for src/contexts/ConnectionContext.tsx: the session check made when a page opens
 *
 * Test IDs: CC-U-001, CC-U-005 through CC-U-007
 * - CC-U-001: Check is sent without waiting for the proxy status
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

interface Message {
    type: string;
    url?: string;
}

describe('ConnectionContext session check on open', () => {
    const originalRuntime = chrome.runtime;
    const originalRuntimeId = chrome.runtime.id;
    let sendMessage: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.useFakeTimers();
        vi.resetModules();

        // The proxy status lookup never answers
        const proxyInfo = new Promise(() => {});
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
            .filter(message => message.type === 'fetch');
    }

    it('CC-U-001: is sent without waiting for the proxy status', async () => {
        // Test
        await openPage();

        // Asserts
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
