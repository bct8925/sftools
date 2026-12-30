/**
 * Tests for src/contexts/ProxyContext.tsx
 *
 * Test IDs: PC-U-001 through PC-U-009
 * - PC-U-001: useProxy throws when used outside ProxyProvider
 * - PC-U-002: Starts disconnected by default
 * - PC-U-003: connect() sets isConnected
 * - PC-U-004: disconnect() clears isConnected
 * - PC-U-005: connect() failure sets error
 * - PC-U-006: checkStatus() syncs connected state
 * - PC-U-007: A status change from another window is shown
 * - PC-U-008: A dropped proxy is shown
 * - PC-U-009: A repeated disconnected status keeps the connect error
 */

import { createElement, type ReactNode } from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

let ProxyProvider: typeof import('../../../src/contexts/ProxyContext').ProxyProvider;
let useProxy: typeof import('../../../src/contexts/ProxyContext').useProxy;

describe('ProxyContext', () => {
    beforeEach(async () => {
        vi.resetModules();
        chrome._resetListeners();

        const contextModule = await import('../../../src/contexts/ProxyContext');
        ProxyProvider = contextModule.ProxyProvider;
        useProxy = contextModule.useProxy;

        // Default: checkStatus on mount returns disconnected
        chrome.runtime.sendMessage.mockResolvedValue({
            success: true,
            connected: false,
        });
    });

    function wrapper({ children }: { children: ReactNode }) {
        return createElement(ProxyProvider, null, children);
    }

    it('PC-U-001: useProxy throws when used outside ProxyProvider', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(() => renderHook(() => useProxy())).toThrow(
            'useProxy must be used within ProxyProvider'
        );
        spy.mockRestore();
    });

    it('PC-U-002: starts disconnected', async () => {
        const { result } = renderHook(() => useProxy(), { wrapper });

        await act(async () => {});

        expect(result.current.isConnected).toBe(false);
    });

    it('PC-U-003: connect() sets isConnected', async () => {
        const { result } = renderHook(() => useProxy(), { wrapper });
        await act(async () => {});

        chrome.runtime.sendMessage.mockResolvedValueOnce({
            success: true,
            httpPort: 3000,
            version: '1.0.0',
        });

        await act(async () => {
            await result.current.connect();
        });

        expect(result.current.isConnected).toBe(true);
        expect(result.current.httpPort).toBe(3000);
        expect(result.current.version).toBe('1.0.0');
    });

    it('PC-U-004: disconnect() clears isConnected', async () => {
        const { result } = renderHook(() => useProxy(), { wrapper });
        await act(async () => {});

        // Connect first
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            success: true,
            httpPort: 3000,
            version: '1.0.0',
        });
        await act(async () => {
            await result.current.connect();
        });
        expect(result.current.isConnected).toBe(true);

        // Now disconnect
        chrome.runtime.sendMessage.mockResolvedValueOnce({ success: true });
        await act(async () => {
            await result.current.disconnect();
        });

        expect(result.current.isConnected).toBe(false);
    });

    it('PC-U-005: connect() failure sets error', async () => {
        const { result } = renderHook(() => useProxy(), { wrapper });
        await act(async () => {});

        chrome.runtime.sendMessage.mockResolvedValueOnce({
            success: false,
            error: 'Native host not found',
        });

        await act(async () => {
            await result.current.connect();
        });

        expect(result.current.isConnected).toBe(false);
        expect(result.current.error).toBe('Native host not found');
    });

    it('PC-U-006: checkStatus() syncs connected state', async () => {
        const { result } = renderHook(() => useProxy(), { wrapper });
        await act(async () => {});

        expect(result.current.isConnected).toBe(false);

        // Proxy connected externally (e.g. auto-connect on startup)
        chrome.runtime.sendMessage.mockResolvedValueOnce({
            success: true,
            connected: true,
            httpPort: 3000,
            version: '1.0.0',
        });

        await act(async () => {
            await result.current.checkStatus();
        });

        expect(result.current.isConnected).toBe(true);
    });

    describe('status changes from the service worker', () => {
        function publish(connected: boolean) {
            act(() => {
                chrome._triggerMessage({
                    type: 'proxyStatus',
                    connected,
                    httpPort: connected ? 3000 : null,
                    version: connected ? '1.0.0' : null,
                });
            });
        }

        it('PC-U-007: shows a proxy that was connected from another window', async () => {
            const { result } = renderHook(() => useProxy(), { wrapper });
            await act(async () => {});

            publish(true);

            expect(result.current.isConnected).toBe(true);
            expect(result.current.httpPort).toBe(3000);
            expect(result.current.version).toBe('1.0.0');
        });

        it('PC-U-008: shows that the proxy dropped', async () => {
            const { result } = renderHook(() => useProxy(), { wrapper });
            await act(async () => {});
            publish(true);

            publish(false);

            expect(result.current.isConnected).toBe(false);
            expect(result.current.httpPort).toBeNull();
        });

        it('PC-U-009: keeps the connect error when the status stays disconnected', async () => {
            const { result } = renderHook(() => useProxy(), { wrapper });
            await act(async () => {});
            chrome.runtime.sendMessage.mockResolvedValueOnce({
                success: false,
                error: 'Native host not found',
            });
            await act(async () => {
                await result.current.connect();
            });

            publish(false);

            expect(result.current.error).toBe('Native host not found');
        });
    });
});
