/**
 * A request handed to the native port is never sent again (issue #179). Wires the real page
 * fetch module to the real background and native-messaging modules; only the native port and
 * the network are fake.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock } from '../mocks/chrome';

Object.assign(globalThis, { chrome: chromeMock });

vi.mock('../../../src/background/debug', () => ({
    debugInfo: vi.fn(),
}));

type MessageListener = (
    request: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void
) => boolean | void;

interface PortMessage {
    id: number;
    type: string;
}

const ORG_URL = 'https://example.my.salesforce.com/services/data/v62.0';
const RECORD_URL = `${ORG_URL}/sobjects/Account`;
// An Apex run is a GET with side effects, so the method can't make a resend safe
const APEX_URL = `${ORG_URL}/tooling/executeAnonymous/?anonymousBody=insert`;
const CHECK_FIRST = /may have gone through.*Check before trying again/;
// Longer than the limit for Salesforce requests, which must stay under Chrome's 5 minutes
const PAST_TIMEOUT_MS = 299_000;

describe('a request handed to the proxy', () => {
    const originalAddListener = chrome.runtime.onMessage.addListener;
    const originalRuntimeId = chrome.runtime.id;
    let pageFetch: typeof import('../../../src/api/fetch');
    /** Requests handed to the native port */
    let handedOver: PortMessage[];
    /** Requests that left without the proxy */
    let network: ReturnType<typeof vi.fn>;
    let answer: (message: Record<string, unknown>) => void;
    let dropPort: () => void;

    beforeEach(async () => {
        vi.resetModules();
        vi.useFakeTimers();
        chromeMock._reset();
        handedOver = [];
        // Only the background's listener: a page never receives its own messages
        let listener: MessageListener | undefined;

        const events = { addListener: vi.fn() };
        Object.assign(chrome, { action: { onClicked: events } });
        Object.assign(chrome.contextMenus, { onClicked: events });
        Object.assign(chrome.runtime, { onInstalled: events, id: 'real-extension-id' });
        Object.assign(chrome.runtime.onMessage, {
            addListener: (added: MessageListener) => {
                listener ??= added;
            },
        });
        chrome.runtime.sendMessage.mockImplementation(
            (message: unknown) => new Promise(resolve => listener!(message, {}, resolve))
        );

        Object.assign(chrome.runtime, {
            connectNative: () => {
                let receive: (message: unknown) => void;
                return {
                    postMessage: (message: PortMessage) => {
                        if (message.type !== 'init') {
                            handedOver.push(message);
                            answer = response => receive({ id: message.id, ...response });
                            return;
                        }
                        const init = { success: true, httpPort: 8080, secret: 's' };
                        void Promise.resolve().then(() => receive({ id: message.id, ...init }));
                    },
                    disconnect: vi.fn(),
                    onMessage: {
                        addListener: (added: typeof receive) => {
                            receive = added;
                        },
                    },
                    onDisconnect: {
                        addListener: (added: () => void) => {
                            dropPort = added;
                        },
                    },
                };
            },
        });

        network = vi.fn(async () => new Response('{}'));
        vi.stubGlobal('fetch', network);

        await import('../../../src/background/background');
        pageFetch = await import('../../../src/api/fetch');
        await chrome.runtime.sendMessage({ type: 'connectProxy' });
    });

    afterEach(() => {
        Object.assign(chrome.runtime.onMessage, { addListener: originalAddListener });
        Object.assign(chrome.runtime, { id: originalRuntimeId });
        chrome.runtime.sendMessage.mockReset();
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Start a request and run until it is waiting for an answer */
    async function send(url: string, body?: string) {
        const response = pageFetch.smartFetch(url, { method: body ? 'POST' : 'GET', body });
        await vi.advanceTimersByTimeAsync(0);
        return { response };
    }

    it.each([
        ['a write times out', RECORD_URL, '{}', () => vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS)],
        [
            'an Apex run times out',
            APEX_URL,
            undefined,
            () => vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS),
        ],
        ['the proxy disconnects', RECORD_URL, '{}', () => dropPort()],
        [
            'the proxy reports no HTTP status',
            RECORD_URL,
            '{}',
            () => answer({ success: false, error: 'fetch failed' }),
        ],
        [
            'the large response cannot be downloaded',
            RECORD_URL,
            '{}',
            () => {
                network.mockRejectedValueOnce(new TypeError('Failed to fetch'));
                answer({ success: true, largePayload: 'payload-1' });
            },
        ],
    ])('is sent once when %s', async (_case, url, body, fail) => {
        // Test
        const { response } = await send(url, body);
        await fail();

        // Asserts
        await expect(response).resolves.toMatchObject({
            success: false,
            status: 0,
            maybeSent: true,
            error: expect.stringMatching(CHECK_FIRST),
        });
        expect(handedOver).toHaveLength(1);
        const salesforceCalls = network.mock.calls.filter(([called]) => called === url);
        expect(salesforceCalls).toHaveLength(0);
    });

    it('is not sent again when the service worker dies before answering', async () => {
        // Setup
        chrome.runtime.sendMessage.mockRejectedValueOnce(new Error('message channel closed'));

        // Test
        const { response } = await send(RECORD_URL, '{}');

        // Asserts
        await expect(response).resolves.toMatchObject({
            maybeSent: true,
            error: expect.stringMatching(CHECK_FIRST),
        });
        expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith(
            expect.objectContaining({ type: 'fetch' })
        );
    });

    it('waits minutes for a slow answer', async () => {
        // Setup
        const { response } = await send(RECORD_URL, '{}');
        await vi.advanceTimersByTimeAsync(3 * 60_000);

        // Test
        answer({ success: true, status: 201 });

        // Asserts
        await expect(response).resolves.toMatchObject({ success: true, status: 201 });
        expect(network).not.toHaveBeenCalled();
    });

    it('leaves the proxy in use after a timeout', async () => {
        // Setup
        await send(RECORD_URL, '{}');
        await vi.advanceTimersByTimeAsync(PAST_TIMEOUT_MS);

        // Test
        await send(RECORD_URL, '{}');

        // Asserts
        expect(handedOver).toHaveLength(2);
        expect(network).not.toHaveBeenCalled();
    });

    it('raises a clear error without the CORS popup', async () => {
        // Setup
        const auth = await import('../../../src/auth/auth');
        const { salesforceRequest } = await import('../../../src/api/salesforce-request');
        auth.setActiveConnection({
            id: 'conn-1',
            instanceUrl: 'https://example.my.salesforce.com',
            accessToken: 'token',
        } as Parameters<typeof auth.setActiveConnection>[0]);
        const onCorsError = vi.fn();
        document.addEventListener('show-cors-error', onCorsError);

        // Test
        const request = salesforceRequest('/services/data/v62.0/sobjects/Account', {
            method: 'POST',
            body: '{}',
        });
        const rejected = expect(request).rejects.toThrow(CHECK_FIRST);
        await vi.advanceTimersByTimeAsync(0);
        answer({ success: false, error: 'Failed to fetch' });

        // Asserts
        await rejected;
        expect(onCorsError).not.toHaveBeenCalled();
        document.removeEventListener('show-cors-error', onCorsError);
    });

    it('goes directly instead when the proxy was already disconnected', async () => {
        // Setup
        dropPort();

        // Test
        const { response } = await send(RECORD_URL, '{}');

        // Asserts
        await expect(response).resolves.toMatchObject({ success: true, status: 200 });
        expect(handedOver).toHaveLength(0);
        expect(network).toHaveBeenCalledTimes(1);
    });

    /** The answer of the real proxy REST handler when its fetch fails this way */
    async function getProxyAnswer(cause: { code: string; syscall: string }) {
        const { handleRest } = await import('../../../sftools-proxy/src/handlers/rest.js');
        network.mockRejectedValueOnce(new TypeError('fetch failed', { cause }));
        const proxyAnswer = await handleRest({ url: RECORD_URL, method: 'POST', body: '{}' });
        network.mockClear();
        return proxyAnswer;
    }

    it('goes directly once when the proxy never connected to Salesforce', async () => {
        // Setup
        const { response } = await send(RECORD_URL, '{}');

        // Test
        answer(await getProxyAnswer({ code: 'ENOTFOUND', syscall: 'getaddrinfo' }));

        // Asserts
        await expect(response).resolves.toMatchObject({ success: true, status: 200 });
        expect(handedOver).toHaveLength(1);
        expect(network).toHaveBeenCalledTimes(1);
    });

    it('is not sent again when the connection was reset after sending', async () => {
        // Setup
        const { response } = await send(RECORD_URL, '{}');

        // Test
        answer(await getProxyAnswer({ code: 'ECONNRESET', syscall: 'read' }));

        // Asserts
        await expect(response).resolves.toMatchObject({ maybeSent: true });
        expect(network).not.toHaveBeenCalled();
    });

    it('goes directly instead when a large body cannot be uploaded to the proxy', async () => {
        // Setup
        network.mockRejectedValueOnce(new TypeError('Failed to fetch'));

        // Test
        const { response } = await send(RECORD_URL, 'x'.repeat(800 * 1024));

        // Asserts
        await expect(response).resolves.toMatchObject({ success: true, status: 200 });
        expect(handedOver).toHaveLength(0);
        const salesforceCalls = network.mock.calls.filter(([called]) => called === RECORD_URL);
        expect(salesforceCalls).toHaveLength(1);
    });
});
