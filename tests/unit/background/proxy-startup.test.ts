/**
 * Tests for the proxy auto-connect in src/background/background.ts: what a page that wakes
 * the service worker is told about the proxy. Uses the real native-messaging module.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock } from '../mocks/chrome';

Object.assign(globalThis, { chrome: chromeMock });

vi.mock('../../../src/background/debug', () => ({
    debugInfo: vi.fn(),
}));

type MessageListener = (
    request: { type: string },
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void
) => boolean | void;

describe('proxy auto-connect on service worker start', () => {
    const originalAddListener = chrome.runtime.onMessage.addListener;
    let messageListener: MessageListener;
    let connectNative: ReturnType<typeof vi.fn>;
    let answerInit: (response: Record<string, unknown>) => void;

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

        connectNative = vi.fn(() => {
            let receive: (message: unknown) => void;
            return {
                postMessage: ({ id }: { id: number }) => {
                    answerInit = response => receive({ id, ...response });
                },
                disconnect: vi.fn(),
                onMessage: {
                    addListener: (listener: typeof receive) => {
                        receive = listener;
                    },
                },
                onDisconnect: { addListener: vi.fn() },
            };
        });
        Object.assign(chrome.runtime, { connectNative });
    });

    afterEach(() => {
        Object.assign(chrome.runtime.onMessage, { addListener: originalAddListener });
        vi.restoreAllMocks();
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
});
