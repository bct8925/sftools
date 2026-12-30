/**
 * Tests for src/hooks/useSubscription.ts
 *
 * Test IDs: SUB-U-001 through SUB-U-010
 * The Platform is faked; the Active Connection and Proxy status are set per test.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSubscription } from '../../../src/hooks/useSubscription';
import type { HostMessage } from '../../../src/platform';

const app = vi.hoisted(() => ({
    connectionId: 'conn-a',
    isProxyConnected: true,
    token: 'token-1',
}));

const platform = vi.hoisted(() => {
    const listeners = new Set<(message: HostMessage) => void>();
    return {
        listeners,
        sendMessage: vi.fn<(message: HostMessage) => Promise<unknown>>(),
        onMessage(listener: (message: HostMessage) => void) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },
    };
});

vi.mock('../../../src/platform', () => ({ getPlatform: () => platform }));
vi.mock('../../../src/auth/auth', () => ({
    getInstanceUrl: () => 'https://org.my.salesforce.com',
    getAccessToken: () => app.token,
    getActiveConnectionId: () => app.connectionId,
}));
vi.mock('../../../src/contexts/ConnectionContext', () => ({
    useConnection: () => ({
        activeConnection: { id: app.connectionId, accessToken: app.token },
    }),
}));
vi.mock('../../../src/contexts/ProxyContext', () => ({
    useProxy: () => ({ isConnected: app.isProxyConnected }),
}));

const REQUEST = { channel: '/event/Order_Event__e', replayPreset: 'LATEST' };

function emit(message: HostMessage) {
    act(() => platform.listeners.forEach(listener => listener(message)));
}

function unsubscribedIds() {
    return platform.sendMessage.mock.calls
        .map(([message]) => message)
        .filter(message => message.type === 'unsubscribe')
        .map(message => message.subscriptionId);
}

/** Make the next subscribe wait until the returned function is called */
function holdReply() {
    let reply!: (response: unknown) => void;
    platform.sendMessage.mockImplementationOnce(() => new Promise(resolve => (reply = resolve)));
    return (response: unknown) => act(async () => reply(response));
}

function renderSubscription() {
    const handlers = { onOpen: vi.fn(), onEvent: vi.fn(), onDrop: vi.fn() };
    const hook = renderHook(() => useSubscription(handlers));
    return { ...hook, handlers };
}

async function renderOpenSubscription() {
    const rendered = renderSubscription();
    await act(() => rendered.result.current.open(REQUEST));
    return rendered;
}

describe('useSubscription', () => {
    beforeEach(() => {
        Object.assign(app, { connectionId: 'conn-a', isProxyConnected: true, token: 'token-1' });
        platform.listeners.clear();
        platform.sendMessage.mockReset();
        platform.sendMessage.mockResolvedValue({ success: true, subscriptionId: 'sub-1' });
    });

    it('SUB-U-001: opens on the Active Connection and passes on only its own events', async () => {
        // Test
        const { result, handlers } = await renderOpenSubscription();
        emit({ type: 'streamEvent', subscriptionId: 'other', event: { replayId: 1 } });
        emit({ type: 'streamEvent', subscriptionId: 'sub-1', event: { replayId: 2 } });

        // Asserts
        expect(result.current.status).toBe('open');
        expect(platform.sendMessage).toHaveBeenCalledWith({
            type: 'subscribe',
            instanceUrl: 'https://org.my.salesforce.com',
            accessToken: 'token-1',
            connectionId: 'conn-a',
            ...REQUEST,
        });
        expect(handlers.onOpen).toHaveBeenCalledWith(REQUEST);
        expect(handlers.onEvent.mock.calls).toEqual([[{ replayId: 2 }]]);
    });

    it.each([
        [{ type: 'streamError', error: 'Connection reset' }, 'Connection reset'],
        [{ type: 'streamEnd' }, 'Stream ended by server'],
    ])('SUB-U-002: drops once and closes on %o', async (message, reason) => {
        // Setup
        const { result, handlers, unmount } = await renderOpenSubscription();

        // Test
        emit({ ...message, subscriptionId: 'sub-1' });
        emit({ type: 'streamEnd', subscriptionId: 'sub-1' });
        unmount();

        // Asserts
        expect(result.current.status).toBe('closed');
        expect(handlers.onDrop.mock.calls).toEqual([[reason]]);
        expect(unsubscribedIds()).toEqual(['sub-1']);
    });

    it('SUB-U-003: user close sends one unsubscribe and reports no drop', async () => {
        // Setup
        const { result, handlers, unmount } = await renderOpenSubscription();

        // Test
        act(() => result.current.close());
        act(() => result.current.close());
        unmount();

        // Asserts
        expect(handlers.onDrop).not.toHaveBeenCalled();
        expect(unsubscribedIds()).toEqual(['sub-1']);
        expect(platform.listeners.size).toBe(0);
    });

    it('SUB-U-004: unmount closes without reporting a drop', async () => {
        // Setup
        const { handlers, unmount } = await renderOpenSubscription();

        // Test
        unmount();

        // Asserts
        expect(handlers.onDrop).not.toHaveBeenCalled();
        expect(unsubscribedIds()).toEqual(['sub-1']);
    });

    it('SUB-U-005: a switch of Active Connection closes; a token refresh does not', async () => {
        // Setup
        const { result, rerender, handlers } = await renderOpenSubscription();

        // Test
        app.token = 'token-2';
        rerender();
        const afterRefresh = unsubscribedIds();
        app.connectionId = 'conn-b';
        rerender();

        // Asserts
        expect(afterRefresh).toEqual([]);
        expect(unsubscribedIds()).toEqual(['sub-1']);
        expect(result.current.status).toBe('closed');
        expect(handlers.onDrop).not.toHaveBeenCalled();
    });

    it.each(['switch', 'unmount', 'close'])(
        'SUB-U-006: a reply that arrives after %s is unsubscribed',
        async action => {
            // Setup
            const reply = holdReply();
            const { result, rerender, unmount, handlers } = renderSubscription();
            act(() => void result.current.open(REQUEST));

            // Test
            if (action === 'switch') {
                app.connectionId = 'conn-b';
                rerender();
            } else if (action === 'unmount') {
                unmount();
            } else {
                act(() => result.current.close());
            }
            await reply({ success: true, subscriptionId: 'sub-late' });

            // Asserts
            expect(unsubscribedIds()).toEqual(['sub-late']);
            expect(handlers.onOpen).not.toHaveBeenCalled();
            expect(handlers.onDrop).not.toHaveBeenCalled();
        }
    );

    it('SUB-U-007: delivers messages that arrive before the reply', async () => {
        // Setup
        const reply = holdReply();
        const { result, handlers } = renderSubscription();
        act(() => void result.current.open(REQUEST));

        // Test
        emit({ type: 'streamEvent', subscriptionId: 'sub-1', event: { replayId: 7 } });
        emit({ type: 'streamError', subscriptionId: 'sub-1', error: 'Unknown channel' });
        await reply({ success: true, subscriptionId: 'sub-1' });

        // Asserts
        expect(handlers.onEvent).toHaveBeenCalledWith({ replayId: 7 });
        expect(handlers.onDrop).toHaveBeenCalledWith('Unknown channel');
        expect(unsubscribedIds()).toEqual(['sub-1']);
    });

    it.each([
        [() => Promise.resolve({ success: false, error: 'No such topic' }), 'No such topic'],
        [() => Promise.reject(new Error('Port closed')), 'Port closed'],
    ])('SUB-U-008: reports a subscribe that fails', async (respond, reason) => {
        // Setup
        platform.sendMessage.mockImplementationOnce(respond);

        // Test
        const { result, handlers } = await renderOpenSubscription();

        // Asserts
        expect(result.current.status).toBe('closed');
        expect(handlers.onDrop).toHaveBeenCalledWith(reason);
        expect(unsubscribedIds()).toEqual([]);
    });

    it('SUB-U-009: losing the Proxy drops the Subscription', async () => {
        // Setup
        const { rerender, handlers } = await renderOpenSubscription();

        // Test
        app.isProxyConnected = false;
        rerender();

        // Asserts
        expect(handlers.onDrop).toHaveBeenCalledWith('Proxy disconnected');
        expect(unsubscribedIds()).toEqual(['sub-1']);
    });

    it('SUB-U-010: opening again closes the previous Subscription first', async () => {
        // Setup
        const { result, unmount } = await renderOpenSubscription();
        platform.sendMessage.mockResolvedValue({ success: true, subscriptionId: 'sub-2' });

        // Test
        await act(() => result.current.open(REQUEST));
        unmount();

        // Asserts
        expect(unsubscribedIds()).toEqual(['sub-1', 'sub-2']);
    });
});
