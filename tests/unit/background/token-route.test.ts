/**
 * How sign-in and token renewal reach Salesforce when the proxy is connected (issue #203).
 * Sign-in codes and refresh tokens are single-use, so a token request goes directly only when
 * the proxy never sent it. Uses the real background, auth, dpop and native-messaging modules;
 * only the native port and the network are fake.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock } from '../mocks/chrome';
import { createMemoryKeyStore, decodeProof } from '../mocks/dpop';
import { createMockConnection } from '../mocks/salesforce';

Object.assign(globalThis, { chrome: chromeMock });

vi.mock('../../../src/background/debug', () => ({
    debugInfo: vi.fn(),
}));

type MessageListener = (
    request: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: Record<string, unknown>) => void
) => boolean | void;

interface PortMessage {
    id: number;
    type: string;
    url: string;
    headers: Record<string, string>;
    body: string;
}

const LOGIN_DOMAIN = 'https://login.salesforce.com';
const TOKEN_URL = `${LOGIN_DOMAIN}/services/oauth2/token`;
const RECORD_URL = 'https://example.my.salesforce.com/services/data/v62.0/sobjects/Account/001';
const NOT_SENT = { success: false, error: 'fetch failed', notSent: true };
const TOKENS = JSON.stringify({
    access_token: 'new-at',
    refresh_token: 'new-rt',
    instance_url: 'https://example.my.salesforce.com',
    token_type: 'DPoP',
});
const NONCE_CHALLENGE = {
    success: false,
    status: 400,
    headers: { 'dpop-nonce': 'n-1' },
    data: JSON.stringify({ error: 'use_dpop_nonce' }),
};

describe('a token request while the proxy is connected', () => {
    const originalAddListener = chrome.runtime.onMessage.addListener;
    let listener: MessageListener;
    /** Token requests handed to the native port */
    let proxied: PortMessage[];
    /** Token requests that left without the proxy */
    let direct: { headers: Record<string, string>; body: string }[];
    let answerFromProxy: (message: PortMessage) => Record<string, unknown> | null;
    let answerDirectly: () => Response;
    let dropPort: () => void;

    beforeEach(async () => {
        vi.resetModules();
        chromeMock._reset();
        chromeMock.permissions.contains.mockResolvedValue(true);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        proxied = [];
        direct = [];
        answerFromProxy = () => NOT_SENT;
        answerDirectly = () => new Response(TOKENS);

        const events = { addListener: vi.fn() };
        Object.assign(chrome, { action: { onClicked: events } });
        Object.assign(chrome.contextMenus, { onClicked: events });
        Object.assign(chrome.runtime, { onInstalled: events, connectNative: connectFakePort });
        Object.assign(chrome.runtime.onMessage, {
            addListener: (added: MessageListener) => {
                listener = added;
            },
        });
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string, init: (typeof direct)[number]) => {
                if (url !== TOKEN_URL) return new Response('{}');
                direct.push(init);
                return answerDirectly();
            })
        );

        const { setDpopKeyStore } = await import('../../../src/background/dpop.testing');
        setDpopKeyStore(createMemoryKeyStore());
        await import('../../../src/background/background');
        await send({ type: 'connectProxy' });
    });

    afterEach(() => {
        Object.assign(chrome.runtime.onMessage, { addListener: originalAddListener });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    /** A native port: Salesforce answers 401 to an old token, `answerFromProxy` the rest */
    function connectFakePort() {
        let receive: (message: unknown) => void;
        const getAnswer = (message: PortMessage) => {
            if (message.type === 'init') return { success: true, httpPort: 8080, secret: 's' };
            if (message.url !== TOKEN_URL) {
                const isRenewed = message.headers.Authorization.endsWith(' new-at');
                return { success: isRenewed, status: isRenewed ? 200 : 401 };
            }
            proxied.push(message);
            return answerFromProxy(message);
        };
        return {
            postMessage: (message: PortMessage) => {
                const answer = getAnswer(message);
                if (answer)
                    void Promise.resolve().then(() => receive({ id: message.id, ...answer }));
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
    }

    function send(request: Record<string, unknown>): Promise<Record<string, unknown>> {
        return new Promise(resolve => listener(request, {}, resolve));
    }

    function signIn(options: Record<string, unknown> = {}) {
        return send({
            type: 'tokenExchange',
            code: 'code',
            redirectUri: 'https://sftools.dev/callback',
            loginDomain: LOGIN_DOMAIN,
            clientId: 'cid',
            codeVerifier: 'verifier',
            ...options,
        });
    }

    /** Send a request whose access token has expired, so that the session has to be renewed */
    function sendWithExpiredToken(sessionType: 'DPoP' | 'Bearer' | 'Legacy') {
        const tokenType = sessionType === 'DPoP' ? 'DPoP' : 'Bearer';
        const connection = createMockConnection({
            id: 'conn-1',
            accessToken: 'old-at',
            refreshToken: 'old-rt',
            loginDomain: LOGIN_DOMAIN,
            sessionType,
            tokenType,
        });
        chrome._setStorageData({ connections: [connection] });
        return send({
            type: 'fetch',
            url: RECORD_URL,
            options: { method: 'GET', headers: { Authorization: `${tokenType} old-at` } },
            connectionId: 'conn-1',
        });
    }

    describe('that the proxy never sent', () => {
        it('signs in directly', async () => {
            // Test
            const response = await signIn();

            // Asserts
            expect(response).toMatchObject({ success: true, accessToken: 'new-at' });
            expect(proxied).toHaveLength(1);
            expect(direct).toHaveLength(1);
            const proof = await decodeProof(direct[0].headers.DPoP);
            expect(proof.signatureValid).toBe(true);
        });

        it.each(['DPoP', 'Bearer'] as const)('renews a %s session directly', async sessionType => {
            // Test
            const response = await sendWithExpiredToken(sessionType);

            // Asserts
            expect(response).toMatchObject({ success: true, status: 200 });
            expect(direct).toHaveLength(1);
            expect(new URLSearchParams(direct[0].body).get('refresh_token')).toBe('old-rt');
        });

        it('answers a DPoP nonce challenge on the direct route', async () => {
            // Setup
            answerDirectly = () => {
                if (direct.length > 1) return new Response(TOKENS);
                const { status, headers, data } = NONCE_CHALLENGE;
                return new Response(data, { status, headers });
            };

            // Test
            const response = await signIn();

            // Asserts
            expect(response).toMatchObject({ success: true });
            expect(direct).toHaveLength(2);
            const proof = await decodeProof(direct[1].headers.DPoP);
            expect(proof.payload.nonce).toBe('n-1');
        });

        it('says so when neither route reaches Salesforce', async () => {
            // Setup
            answerDirectly = () => {
                throw new TypeError('Failed to fetch');
            };

            // Test
            const response = await signIn();

            // Asserts
            expect(response).toMatchObject({
                success: false,
                error: expect.stringContaining('Neither the proxy nor Chrome'),
            });
            expect(direct).toHaveLength(1);
        });

        it('fails without site access, and is not tried directly', async () => {
            // Setup
            chromeMock.permissions.contains.mockResolvedValue(false);

            // Test
            const response = await signIn();

            // Asserts
            expect(response).toMatchObject({ success: false, error: 'fetch failed' });
            expect(direct).toHaveLength(0);
        });

        it('fails for a Legacy sign-in, even with site access', async () => {
            // Test
            const response = await signIn({ useDpop: false, proxyOnly: true });

            // Asserts
            expect(response).toMatchObject({ success: false });
            expect(proxied).toHaveLength(1);
            expect(direct).toHaveLength(0);
        });

        it('fails for a Legacy renewal, even with site access', async () => {
            // Test
            const response = await sendWithExpiredToken('Legacy');

            // Asserts
            expect(response).toMatchObject({ success: false, authExpired: true });
            expect(proxied).toHaveLength(1);
            expect(direct).toHaveLength(0);
        });
    });

    describe('that may have reached Salesforce', () => {
        const MAYBE_SENT: [string, () => Record<string, unknown> | null][] = [
            ['gets no HTTP status', () => ({ success: false, error: 'socket hang up' })],
            [
                'loses the proxy before the answer',
                () => {
                    dropPort();
                    return null;
                },
            ],
        ];

        it.each(MAYBE_SENT)('is not sent again when a sign-in %s', async (_case, answer) => {
            // Setup
            answerFromProxy = answer;

            // Test
            const response = await signIn();

            // Asserts
            expect(response).toMatchObject({
                success: false,
                error: expect.stringContaining('may have gone through'),
            });
            expect(proxied).toHaveLength(1);
            expect(direct).toHaveLength(0);
        });

        it.each(MAYBE_SENT)('is not sent again when a renewal %s', async (_case, answer) => {
            // Setup
            answerFromProxy = answer;

            // Test
            const response = await sendWithExpiredToken('DPoP');

            // Asserts
            expect(response).toMatchObject({ success: false, authExpired: true });
            expect(proxied).toHaveLength(1);
            expect(direct).toHaveLength(0);
        });
    });

    it('answers a DPoP nonce challenge through the proxy', async () => {
        // Setup
        answerFromProxy = () =>
            proxied.length > 1 ? { success: true, status: 200, data: TOKENS } : NONCE_CHALLENGE;

        // Test
        const response = await signIn();

        // Asserts
        expect(response).toMatchObject({ success: true });
        expect(direct).toHaveLength(0);
        const proof = await decodeProof(proxied[1].headers.DPoP);
        expect(proof.payload.nonce).toBe('n-1');
    });

    it('does not send a Legacy renewal directly when the proxy drops just before it', async () => {
        // Setup: the client ID is read after the route check and before the request
        const getManifest = chrome.runtime.getManifest;
        vi.spyOn(chrome.runtime, 'getManifest').mockImplementation(() => {
            dropPort();
            return getManifest();
        });

        // Test
        await sendWithExpiredToken('Legacy');

        // Asserts
        expect(proxied).toHaveLength(0);
        expect(direct).toHaveLength(0);
    });
});
