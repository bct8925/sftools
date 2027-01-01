/**
 * Tests for the proxy auto-connect in src/background/background.ts: how requests of a page
 * that wakes the service worker are routed, and what pages are told about the proxy.
 * Uses the real native-messaging module.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock } from '../mocks/chrome';

Object.assign(globalThis, { chrome: chromeMock });

vi.mock('../../../src/background/debug', () => ({
    debugInfo: vi.fn(),
}));

type MessageListener = (
    request: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void
) => boolean | void;

describe('proxy auto-connect on service worker start', () => {
    const originalAddListener = chrome.runtime.onMessage.addListener;
    let messageListener: MessageListener;
    let connectNative: ReturnType<typeof vi.fn>;
    let answerInit: (response: Record<string, unknown>) => void;
    let dropProxy: () => void;
    let posted: string[];

    beforeEach(() => {
        vi.resetModules();
        chromeMock._reset();
        vi.spyOn(console, 'error').mockImplementation(() => {});

        // Chrome APIs that background.ts registers with and chromeMock doesn't have
        const events = { addListener: vi.fn() };
        Object.assign(chrome, { action: { onClicked: events } });
        Object.assign(chrome.contextMenus, { onClicked: events });
        Object.assign(chrome.runtime, { onInstalled: events });
        Object.assign(chrome.runtime.onMessage, {
            addListener: (listener: MessageListener) => {
                messageListener = listener;
            },
        });

        posted = [];
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => new Response('{}'))
        );
        connectNative = vi.fn(() => {
            let receive: (message: unknown) => void;
            return {
                postMessage: ({ id, type }: { id: number; type: string }) => {
                    posted.push(type);
                    if (type === 'init') {
                        answerInit = response => receive({ id, ...response });
                    } else {
                        receive({ id, success: true, status: 200 });
                    }
                },
                disconnect: vi.fn(),
                onMessage: {
                    addListener: (listener: typeof receive) => {
                        receive = listener;
                    },
                },
                onDisconnect: {
                    addListener: (listener: () => void) => {
                        dropProxy = listener;
                    },
                },
            };
        });
        Object.assign(chrome.runtime, { connectNative });
    });

    afterEach(() => {
        Object.assign(chrome.runtime.onMessage, { addListener: originalAddListener });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Start the service worker and ask for the proxy info at once, as the page that woke it does */
    async function askOnStart() {
        await import('../../../src/background/background');
        const onAnswer = vi.fn();
        messageListener({ type: 'getProxyInfo' }, {}, onAnswer);
        return onAnswer;
    }

    /** Let everything that isn't waiting for the native host finish */
    async function settle() {
        await new Promise(resolve => setTimeout(resolve, 0));
    }

    it('answers connected once the handshake is done', async () => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });

        // Test
        const onAnswer = await askOnStart();
        await settle();
        const answersBeforeHandshake = onAnswer.mock.calls.length;
        answerInit({ success: true, httpPort: 8080, secret: 's', version: '1.0' });
        await settle();

        // Asserts
        expect(answersBeforeHandshake).toBe(0);
        expect(onAnswer).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, connected: true, httpPort: 8080 })
        );
    });

    it('answers disconnected when the handshake fails', async () => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });

        // Test
        const onAnswer = await askOnStart();
        await settle();
        answerInit({ success: false, error: 'Init failed' });
        await settle();

        // Asserts
        expect(onAnswer).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, connected: false })
        );
    });

    it('answers disconnected when the proxy setting cannot be read', async () => {
        // Setup
        vi.spyOn(chrome.storage.local, 'get').mockRejectedValue(new Error('Storage failed'));

        // Test
        const onAnswer = await askOnStart();
        await settle();

        // Asserts
        expect(onAnswer).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, connected: false })
        );
    });

    it('answers right away when the proxy is turned off', async () => {
        // Test
        const onAnswer = await askOnStart();
        await settle();

        // Asserts
        expect(connectNative).not.toHaveBeenCalled();
        expect(onAnswer).toHaveBeenCalledWith(
            expect.objectContaining({ success: true, connected: false })
        );
    });

    const INIT_OK = { success: true, httpPort: 8080, secret: 's', version: '1.0' };
    const REQUEST = { type: 'fetch', url: 'https://org.sf.com/api', options: {} };

    function send(request: Record<string, unknown>) {
        const onAnswer = vi.fn();
        messageListener(request, {}, onAnswer);
        return onAnswer;
    }

    function getPublishedStatuses() {
        return chrome.runtime.sendMessage.mock.calls
            .map(([message]) => message)
            .filter(message => message.type === 'proxyStatus');
    }

    it('holds a request until the handshake is done, then uses the proxy', async () => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });
        await import('../../../src/background/background');

        // Test
        const onAnswer = send(REQUEST);
        await settle();
        const answersBeforeHandshake = onAnswer.mock.calls.length;
        answerInit(INIT_OK);
        await settle();

        // Asserts
        expect(answersBeforeHandshake).toBe(0);
        expect(posted).toEqual(['init', 'rest']);
        expect(fetch).not.toHaveBeenCalled();
    });

    const SIGN_IN = {
        type: 'tokenExchange',
        code: 'code',
        redirectUri: 'https://sftools.dev/callback',
        loginDomain: 'https://login.salesforce.com',
        clientId: 'cid',
        useDpop: false,
        proxyOnly: true,
    };

    it.each([
        ['a Legacy sign-in', SIGN_IN, ['init', 'rest']],
        ['the check before a sign-in', { type: 'checkProxyConnection' }, ['init']],
    ])('holds %s until the handshake is done', async (_case, request, expectedPosts) => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });
        await import('../../../src/background/background');

        // Test
        const onAnswer = send(request);
        await settle();
        const answersBeforeHandshake = onAnswer.mock.calls.length;
        answerInit(INIT_OK);
        await settle();

        // Asserts
        expect(answersBeforeHandshake).toBe(0);
        expect(posted).toEqual(expectedPosts);
        expect(onAnswer).toHaveBeenCalledTimes(1);
    });

    it('answers the check before a sign-in after 2 seconds when the proxy never answers', async () => {
        // Setup
        vi.useFakeTimers();
        chrome._setStorageData({ proxyEnabled: true });
        await import('../../../src/background/background');

        // Test
        const onAnswer = send({ type: 'checkProxyConnection' });
        await vi.advanceTimersByTimeAsync(1999);
        const answersBeforeLimit = onAnswer.mock.calls.length;
        await vi.advanceTimersByTimeAsync(1);

        // Asserts
        expect(answersBeforeLimit).toBe(0);
        expect(onAnswer).toHaveBeenCalledWith(expect.objectContaining({ connected: false }));
    });

    it('holds requests for 2 seconds only when the proxy never answers', async () => {
        // Setup
        vi.useFakeTimers();
        chrome._setStorageData({ proxyEnabled: true });
        await import('../../../src/background/background');

        // Test
        send(REQUEST);
        await vi.advanceTimersByTimeAsync(1999);
        const sentBeforeLimit = vi.mocked(fetch).mock.calls.length;
        await vi.advanceTimersByTimeAsync(1);
        const sentAtLimit = vi.mocked(fetch).mock.calls.length;
        send(REQUEST);
        await vi.advanceTimersByTimeAsync(0);

        // Asserts: the limit is shared, so a later request is not held again
        expect(sentBeforeLimit).toBe(0);
        expect(sentAtLimit).toBe(1);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('tells pages when the proxy connects and when it drops unexpectedly', async () => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });
        await import('../../../src/background/background');
        await settle();

        // Test
        answerInit(INIT_OK);
        await settle();
        dropProxy();

        // Asserts
        expect(getPublishedStatuses()).toEqual([
            { type: 'proxyStatus', connected: true, httpPort: 8080, version: '1.0' },
            { type: 'proxyStatus', connected: false, httpPort: null, version: null },
        ]);
    });

    it('tells pages when a user disconnects the proxy', async () => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });
        await import('../../../src/background/background');
        await settle();
        answerInit(INIT_OK);
        await settle();

        // Test
        send({ type: 'disconnectProxy' });

        // Asserts
        expect(getPublishedStatuses().at(-1)).toMatchObject({ connected: false });
    });

    it('tells pages the proxy is gone when a restarted worker cannot reach it', async () => {
        // Setup
        chrome._setStorageData({ proxyEnabled: true });
        connectNative.mockImplementation(() => {
            throw new Error('Native messaging host not found');
        });

        // Test
        await import('../../../src/background/background');
        await settle();

        // Asserts
        expect(getPublishedStatuses()).toEqual([
            { type: 'proxyStatus', connected: false, httpPort: null, version: null },
        ]);
    });
});
