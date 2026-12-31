import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { chromeMock } from '../mocks/chrome';
import { createMockConnection } from '../mocks/salesforce';

Object.assign(globalThis, { chrome: chromeMock });

// Mock chrome APIs not in chromeMock
(chrome as Record<string, unknown>).action = { onClicked: { addListener: vi.fn() } };
(chrome as Record<string, unknown>).sidePanel = { open: vi.fn() };
(chrome as Record<string, unknown>).notifications = { create: vi.fn() };
(chrome.contextMenus as Record<string, unknown>).onClicked = { addListener: vi.fn() };
(chrome.runtime as Record<string, unknown>).onInstalled = { addListener: vi.fn() };

// crypto.randomUUID is used by subscribe handler — no need to mock, we use expect.any(String)

// Helper to create real Response objects for fetch mocking
function mockResponse(
    status: number,
    body: string,
    headers: Record<string, string> = {}
): Response {
    return new Response(body, { status, headers });
}

// Mock dependencies
vi.mock('../../../src/background/native-messaging', () => ({
    connectNative: vi.fn().mockResolvedValue({ success: true }),
    disconnectNative: vi.fn(),
    sendProxyRequest: vi.fn(),
    isProxyConnected: vi.fn().mockReturnValue(false),
    getProxyInfo: vi.fn().mockReturnValue({ connected: false, httpPort: null, hasSecret: false }),
}));

vi.mock('../../../src/background/auth', () => ({
    exchangeCodeForTokens: vi.fn(),
    refreshAccessToken: vi.fn(),
    isReplacedAccessToken: vi.fn().mockReturnValue(false),
    canReachTokenEndpoint: vi.fn(),
    isTokenEndpointReachable: vi.fn(),
}));

vi.mock('../../../src/background/debug', () => ({
    debugInfo: vi.fn(),
}));

vi.mock('../../../src/lib/background-utils', () => ({
    parseLightningUrl: vi.fn(),
    findConnectionByDomain: vi.fn(),
}));

import {
    connectNative,
    disconnectNative,
    sendProxyRequest,
    isProxyConnected,
    getProxyInfo,
} from '../../../src/background/native-messaging';
import {
    exchangeCodeForTokens,
    refreshAccessToken,
    isReplacedAccessToken,
    canReachTokenEndpoint,
    isTokenEndpointReachable,
} from '../../../src/background/auth';
import { parseLightningUrl, findConnectionByDomain } from '../../../src/lib/background-utils';
import { MaybeSentError } from '../../../src/lib/maybe-sent';
import { setDpopKeyStore } from '../../../src/background/dpop.testing';
import { createMemoryKeyStore, decodeProof, sha256Base64Url } from '../mocks/dpop';

// Capture the message listener registered by background.ts
let messageListener: (
    request: Record<string, unknown>,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void
) => boolean | void;

// Override addListener to capture the handler
const origAddListener = chrome.runtime.onMessage.addListener;
(chrome.runtime.onMessage as Record<string, unknown>).addListener = vi.fn(
    (fn: typeof messageListener) => {
        messageListener = fn;
    }
);

// Import background module — this registers the listener
await import('../../../src/background/background');

// Helper to send a message and get the response
function sendMessage(request: Record<string, unknown>): Promise<unknown> {
    return new Promise(resolve => {
        messageListener(request, {}, resolve);
    });
}

describe('background service worker', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        chromeMock._reset();
        vi.mocked(isProxyConnected).mockReturnValue(false);
        // Token endpoint reachable through the proxy (host access covered in auth tests)
        vi.mocked(canReachTokenEndpoint).mockImplementation(() =>
            Promise.resolve(vi.mocked(isProxyConnected)())
        );
        vi.mocked(getProxyInfo).mockReturnValue({
            connected: false,
            httpPort: null,
            version: undefined,
            hasSecret: false,
        });
        globalThis.fetch = vi.fn();
    });

    describe('message routing', () => {
        it('routes fetch to handler', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValue(
                mockResponse(200, '{"ok":true}', { 'content-type': 'application/json' })
            );

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: {} },
            });

            expect(res).toMatchObject({ success: true, status: 200 });
        });

        it('routes connectProxy to native messaging', async () => {
            vi.mocked(connectNative).mockResolvedValue({ success: true, version: '1.0' });

            const res = await sendMessage({ type: 'connectProxy' });

            expect(res).toMatchObject({ success: true });
            expect(connectNative).toHaveBeenCalled();
        });

        it('routes disconnectProxy', async () => {
            const res = await sendMessage({ type: 'disconnectProxy' });

            expect(res).toEqual({ success: true });
            expect(disconnectNative).toHaveBeenCalled();
        });

        it('routes checkProxyConnection', async () => {
            vi.mocked(getProxyInfo).mockReturnValue({
                connected: true,
                httpPort: 8080,
                version: '1.0',
                hasSecret: true,
            });

            const res = await sendMessage({ type: 'checkProxyConnection' });

            expect(res).toMatchObject({ success: true, connected: true, httpPort: 8080 });
        });

        it('routes checkTokenEndpoint', async () => {
            // Setup
            vi.mocked(isTokenEndpointReachable).mockResolvedValue(false);

            // Test
            const res = await sendMessage({
                type: 'checkTokenEndpoint',
                loginDomain: 'https://login.salesforce.com',
            });

            // Asserts
            expect(res).toEqual({ success: true, reachable: false });
            expect(isTokenEndpointReachable).toHaveBeenCalledWith('https://login.salesforce.com');
        });

        it('routes getProxyInfo', async () => {
            const res = await sendMessage({ type: 'getProxyInfo' });
            expect(res).toMatchObject({ success: true });
            expect(getProxyInfo).toHaveBeenCalled();
        });

        it('routes tokenExchange', async () => {
            vi.mocked(exchangeCodeForTokens).mockResolvedValue({
                success: true,
                accessToken: 'at',
                refreshToken: 'rt',
                instanceUrl: 'https://org.sf.com',
                loginDomain: 'https://login.salesforce.com',
                tokenType: 'Bearer',
            });

            const res = await sendMessage({
                type: 'tokenExchange',
                code: 'code',
                redirectUri: 'redir',
                loginDomain: 'https://login.salesforce.com',
                clientId: 'cid',
                codeVerifier: 'verifier',
            });

            expect(res).toMatchObject({ success: true, accessToken: 'at' });
            expect(exchangeCodeForTokens).toHaveBeenCalledWith(
                'code',
                'redir',
                'https://login.salesforce.com',
                'cid',
                'verifier',
                true,
                false
            );
        });

        it('returns false for unknown message type', () => {
            const result = messageListener({ type: 'unknown' }, {}, () => {});
            expect(result).toBe(false);
        });
    });

    describe('proxyRequired wrapper', () => {
        it('returns error when proxy not connected', async () => {
            vi.mocked(isProxyConnected).mockReturnValue(false);

            const res = await sendMessage({
                type: 'subscribe',
                accessToken: 'tok',
                instanceUrl: 'https://org.sf.com',
                channel: '/event/Evt__e',
            });

            expect(res).toEqual({ success: false, error: 'Proxy not connected' });
        });

        it('calls handler when proxy connected', async () => {
            vi.mocked(isProxyConnected).mockReturnValue(true);
            vi.mocked(sendProxyRequest).mockResolvedValue({ success: true });

            const res = await sendMessage({
                type: 'unsubscribe',
                subscriptionId: 'sub-1',
            });

            expect(res).toMatchObject({ success: true });
            expect(sendProxyRequest).toHaveBeenCalledWith({
                type: 'unsubscribe',
                subscriptionId: 'sub-1',
            });
        });

        it('catches handler errors', async () => {
            vi.mocked(isProxyConnected).mockReturnValue(true);
            vi.mocked(sendProxyRequest).mockRejectedValue(new Error('Timeout'));

            const res = await sendMessage({
                type: 'unsubscribe',
                subscriptionId: 'sub-1',
            });

            expect(res).toEqual({ success: false, error: 'Timeout' });
        });
    });

    describe('fetch handler', () => {
        it('converts response headers', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValue(
                mockResponse(200, '{}', { 'Content-Type': 'application/json', 'X-Custom': 'val' })
            );

            const res = (await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: {} },
            })) as Record<string, unknown>;

            expect((res.headers as Record<string, string>)['content-type']).toBe(
                'application/json'
            );
        });

        it('handles network error with status 0', async () => {
            vi.mocked(globalThis.fetch).mockRejectedValue(new Error('Network error'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: {} },
            });

            expect(res).toMatchObject({ success: false, status: 0, error: 'Network error' });
        });

        it('returns non-ok response', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(500, 'error'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: {} },
            });

            expect(res).toMatchObject({ success: false, status: 500, data: 'error' });
        });
    });

    describe('expired session masked as CORS error', () => {
        it('reports authExpired when the origin answers an unauthenticated probe', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: null });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(globalThis.fetch)
                .mockRejectedValueOnce(new TypeError('Failed to fetch'))
                .mockResolvedValueOnce(mockResponse(200, '[]'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/services/data/v62.0/query?q=x',
                options: { method: 'GET', headers: { Authorization: 'Bearer expired' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({
                success: false,
                status: 401,
                authExpired: true,
                connectionId: 'c1',
                error: 'Session expired',
            });
            expect(globalThis.fetch).toHaveBeenLastCalledWith('https://org.sf.com/services/data/', {
                method: 'GET',
                headers: { Accept: 'application/json' },
            });
        });

        it('refreshes the token and retries when the probe succeeds', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: 'rt' });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(true);
            vi.mocked(refreshAccessToken).mockResolvedValue({
                success: true,
                accessToken: 'new-tok',
                tokenType: 'Bearer',
            });
            vi.mocked(globalThis.fetch)
                .mockRejectedValueOnce(new TypeError('Failed to fetch'))
                .mockResolvedValueOnce(mockResponse(200, '[]'))
                .mockResolvedValueOnce(mockResponse(200, '{"ok":true}'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer expired' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: true, status: 200 });
            expect(vi.mocked(globalThis.fetch).mock.calls[2][1]?.headers).toMatchObject({
                Authorization: 'Bearer new-tok',
            });
        });

        it('keeps the CORS network error when the probe also fails', async () => {
            vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError('Failed to fetch'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer tok' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: false, status: 0, error: 'Failed to fetch' });
            expect(globalThis.fetch).toHaveBeenCalledTimes(2);
        });

        it('does not probe unauthenticated requests', async () => {
            vi.mocked(globalThis.fetch).mockRejectedValue(new TypeError('Failed to fetch'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: {} },
            });

            expect(res).toMatchObject({ success: false, status: 0 });
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });
    });

    describe('401 handling', () => {
        it('retries after successful token refresh', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: 'rt' });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(true);
            vi.mocked(refreshAccessToken).mockResolvedValue({
                success: true,
                accessToken: 'new-tok',
                tokenType: 'Bearer',
            });

            vi.mocked(globalThis.fetch)
                .mockResolvedValueOnce(mockResponse(401, ''))
                .mockResolvedValueOnce(mockResponse(200, '{"ok":true}'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer old' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: true, status: 200 });
            expect(refreshAccessToken).toHaveBeenCalled();
            expect(globalThis.fetch).toHaveBeenCalledTimes(2);
            expect(vi.mocked(globalThis.fetch).mock.calls[1][1]?.headers).toMatchObject({
                Authorization: 'Bearer new-tok',
            });
        });

        it('returns authExpired when refresh fails', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: 'rt' });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(true);
            vi.mocked(refreshAccessToken).mockResolvedValue({ success: false, error: 'Revoked' });

            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(401, ''));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer old' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({
                success: false,
                status: 401,
                authExpired: true,
                connectionId: 'c1',
                error: 'Revoked',
            });
        });

        it('refreshes without the proxy when the token endpoint is reachable', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: 'rt' });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(true);
            vi.mocked(refreshAccessToken).mockResolvedValue({
                success: true,
                accessToken: 'new-tok',
                tokenType: 'Bearer',
            });
            vi.mocked(globalThis.fetch)
                .mockResolvedValueOnce(mockResponse(401, ''))
                .mockResolvedValueOnce(mockResponse(200, '{}'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer old' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: true, status: 200 });
            expect(canReachTokenEndpoint).toHaveBeenCalledWith(conn.loginDomain, false);
            expect(refreshAccessToken).toHaveBeenCalled();
        });

        it('checks only the proxy route before refreshing a Legacy session', async () => {
            const conn = createMockConnection({
                id: 'c1',
                refreshToken: 'rt',
                sessionType: 'Legacy',
            });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(false);
            vi.mocked(globalThis.fetch).mockResolvedValueOnce(mockResponse(401, ''));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer old' } },
                connectionId: 'c1',
            });

            expect(canReachTokenEndpoint).toHaveBeenCalledWith(conn.loginDomain, true);
            expect(refreshAccessToken).not.toHaveBeenCalled();
            expect(res).toMatchObject({ success: false, status: 401 });
        });

        it('skips refresh when no refresh token', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: null });
            chromeMock._setStorageData({ connections: [conn] });

            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(401, ''));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer tok' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ authExpired: true, error: 'Session expired' });
            expect(refreshAccessToken).not.toHaveBeenCalled();
        });

        it('skips refresh when proxy not connected', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: 'rt' });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(isProxyConnected).mockReturnValue(false);

            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(401, ''));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer tok' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ authExpired: true, error: 'Session expired' });
            expect(refreshAccessToken).not.toHaveBeenCalled();
        });

        it('skips refresh when no Authorization header', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(401, ''));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: {} },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: false, status: 401 });
            expect(refreshAccessToken).not.toHaveBeenCalled();
        });

        it('skips refresh when no connectionId', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(401, ''));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.sf.com/api',
                options: { method: 'GET', headers: { Authorization: 'Bearer tok' } },
            });

            expect(res).toMatchObject({ success: false, status: 401 });
            expect(refreshAccessToken).not.toHaveBeenCalled();
        });
    });

    describe('request routing', () => {
        const URL_ = 'https://org.my.salesforce.com/services/data/v62.0/sobjects/Account';

        function sendPost(headers: Record<string, string> = {}) {
            return sendMessage({
                type: 'fetch',
                url: URL_,
                options: { method: 'POST', headers, body: '{"a":1}' },
                connectionId: 'c1',
            });
        }

        function proxyAnswers(answer: Record<string, unknown>) {
            vi.mocked(sendProxyRequest).mockResolvedValue(answer as { success: boolean });
        }

        beforeEach(() => {
            vi.mocked(isProxyConnected).mockReturnValue(true);
            vi.mocked(globalThis.fetch).mockImplementation(async () =>
                mockResponse(200, '{"direct":true}')
            );
        });

        it('uses the proxy when it is connected', async () => {
            // Setup
            proxyAnswers({ success: true, status: 200, data: '{}' });

            // Test
            const res = await sendPost({ 'Content-Type': 'application/json' });

            // Asserts
            expect(res).toEqual({ success: true, status: 200, data: '{}' });
            expect(sendProxyRequest).toHaveBeenCalledWith(
                {
                    type: 'rest',
                    url: URL_,
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{"a":1}',
                },
                expect.any(Number)
            );
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });

        it('goes directly when the proxy is not connected', async () => {
            // Setup
            vi.mocked(isProxyConnected).mockReturnValue(false);

            // Test
            const res = await sendPost();

            // Asserts
            expect(res).toMatchObject({ success: true, data: '{"direct":true}' });
            expect(sendProxyRequest).not.toHaveBeenCalled();
        });

        it('falls back to the direct route when the proxy never took the request', async () => {
            // Setup
            vi.mocked(sendProxyRequest).mockRejectedValue(new Error('Native host not connected'));

            // Test
            const res = await sendPost();

            // Asserts
            expect(res).toMatchObject({ success: true, data: '{"direct":true}' });
            expect(globalThis.fetch).toHaveBeenCalledTimes(1);
        });

        it('does not send again, or probe, once the proxy may have sent it', async () => {
            // Setup
            const error = new MaybeSentError('The request timed out');
            vi.mocked(sendProxyRequest).mockRejectedValue(error);

            // Test
            const res = await sendPost({ Authorization: 'Bearer tok' });

            // Asserts
            expect(res).toEqual({
                success: false,
                status: 0,
                error: error.message,
                maybeSent: true,
            });
            expect(globalThis.fetch).not.toHaveBeenCalled();
            expect(sendProxyRequest).toHaveBeenCalledTimes(1);
        });

        it('passes on an answer with no response from Salesforce', async () => {
            // Setup
            const answer = { success: false, status: 0, maybeSent: true, error: 'fetch failed' };
            proxyAnswers(answer);

            // Test
            const res = await sendPost();

            // Asserts
            expect(res).toEqual(answer);
            expect(globalThis.fetch).not.toHaveBeenCalled();
        });

        it('skips an unreachable proxy route for that origin, for 30 seconds', async () => {
            // Setup: a host of its own, as the worker remembers it
            vi.useFakeTimers({ toFake: ['Date'] });
            const request = { type: 'fetch', url: 'https://unreachable.sf.com/x', options: {} };
            proxyAnswers({ success: false, notSent: true, error: 'ENOTFOUND' });

            // Test
            const first = await sendMessage(request);
            proxyAnswers({ success: true, status: 200 });
            vi.advanceTimersByTime(29_999);
            await sendMessage(request);
            const proxyCallsWhileSkipped = vi.mocked(sendProxyRequest).mock.calls.length;
            await sendMessage({ ...request, url: 'https://reachable.sf.com/x' });
            vi.advanceTimersByTime(1);
            const afterWait = await sendMessage(request);
            vi.useRealTimers();

            // Asserts
            expect(first).toMatchObject({ success: true, data: '{"direct":true}' });
            expect(proxyCallsWhileSkipped).toBe(1);
            expect(sendProxyRequest).toHaveBeenCalledTimes(3);
            expect(afterWait).toEqual({ success: true, status: 200 });
        });

        it('adds a DPoP proof on the proxy route too', async () => {
            // Setup
            setDpopKeyStore(createMemoryKeyStore());
            proxyAnswers({ success: true, status: 200 });

            // Test
            await sendPost({ Authorization: 'DPoP tok' });

            // Asserts
            const { headers } = vi.mocked(sendProxyRequest).mock.calls[0][0];
            const { payload } = await decodeProof(headers!.DPoP);
            expect(payload).toMatchObject({ htm: 'POST', htu: URL_ });
            setDpopKeyStore(null);
        });

        it('refreshes for the connection of the request after falling back', async () => {
            // Setup
            chromeMock._setStorageData({
                connections: [createMockConnection({ id: 'c1', refreshToken: null })],
            });
            vi.mocked(sendProxyRequest).mockRejectedValue(new Error('Native host not connected'));
            vi.mocked(globalThis.fetch).mockResolvedValue(mockResponse(401, ''));

            // Test
            const res = await sendPost({ Authorization: 'Bearer tok' });

            // Asserts
            expect(res).toMatchObject({ status: 401, authExpired: true, connectionId: 'c1' });
        });
    });

    describe('streaming handlers', () => {
        beforeEach(() => {
            vi.mocked(isProxyConnected).mockReturnValue(true);
            vi.mocked(sendProxyRequest).mockResolvedValue({ success: true });
        });

        it('subscribe generates subscriptionId', async () => {
            const res = await sendMessage({
                type: 'subscribe',
                accessToken: 'tok',
                instanceUrl: 'https://org.sf.com',
                channel: '/event/Evt__e',
                replayPreset: 'LATEST',
            });

            expect(res).toMatchObject({ success: true, subscriptionId: expect.any(String) });
            expect(sendProxyRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    type: 'subscribe',
                    subscriptionId: expect.any(String),
                    channel: '/event/Evt__e',
                })
            );
        });

        it('getTopic forwards request', async () => {
            await sendMessage({
                type: 'getTopic',
                accessToken: 'tok',
                instanceUrl: 'https://org.sf.com',
                topicName: 'MyTopic',
                tenantId: 'tenant-1',
            });

            expect(sendProxyRequest).toHaveBeenCalledWith({
                type: 'getTopic',
                accessToken: 'tok',
                instanceUrl: 'https://org.sf.com',
                topicName: 'MyTopic',
                tenantId: 'tenant-1',
            });
        });

        it('getSchema forwards request', async () => {
            await sendMessage({
                type: 'getSchema',
                accessToken: 'tok',
                instanceUrl: 'https://org.sf.com',
                schemaId: 'schema-1',
                tenantId: 'tenant-1',
            });

            expect(sendProxyRequest).toHaveBeenCalledWith({
                type: 'getSchema',
                accessToken: 'tok',
                instanceUrl: 'https://org.sf.com',
                schemaId: 'schema-1',
                tenantId: 'tenant-1',
            });
        });
    });

    describe('error handling', () => {
        it('catches handler errors and returns error response', async () => {
            vi.mocked(connectNative).mockRejectedValue(new Error('Connection failed'));

            const res = await sendMessage({ type: 'connectProxy' });

            expect(res).toEqual({ success: false, error: 'Connection failed' });
        });
    });

    describe('DPoP-bound requests', () => {
        beforeEach(() => {
            setDpopKeyStore(createMemoryKeyStore());
        });

        afterEach(() => {
            setDpopKeyStore(null);
        });

        function sentHeaders(call: number): Record<string, string> {
            return vi.mocked(globalThis.fetch).mock.calls[call][1]?.headers as Record<
                string,
                string
            >;
        }

        it('adds a proof bound to the access token', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValueOnce(mockResponse(200, '{}'));

            await sendMessage({
                type: 'fetch',
                url: 'https://org.my.salesforce.com/services/data/v62.0/query?q=x',
                options: { method: 'GET', headers: { Authorization: 'DPoP tok' } },
                connectionId: 'c1',
            });

            const headers = sentHeaders(0);
            expect(headers.Authorization).toBe('DPoP tok');
            const { payload, signatureValid } = await decodeProof(headers.DPoP);
            expect(signatureValid).toBe(true);
            expect(payload).toMatchObject({
                htm: 'GET',
                htu: 'https://org.my.salesforce.com/services/data/v62.0/query',
                ath: await sha256Base64Url('tok'),
            });
        });

        it('sends no proof with a Bearer token', async () => {
            vi.mocked(globalThis.fetch).mockResolvedValueOnce(mockResponse(200, '{}'));

            await sendMessage({
                type: 'fetch',
                url: 'https://org.my.salesforce.com/x',
                options: { method: 'GET', headers: { Authorization: 'Bearer tok' } },
            });

            expect(sentHeaders(0).DPoP).toBeUndefined();
        });

        it('retries once with the nonce from a use_dpop_nonce challenge', async () => {
            vi.mocked(globalThis.fetch)
                .mockResolvedValueOnce(
                    mockResponse(401, '', {
                        'WWW-Authenticate': 'DPoP error="use_dpop_nonce"',
                        'DPoP-Nonce': 'n-1',
                    })
                )
                .mockResolvedValueOnce(mockResponse(200, '{"ok":true}'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.my.salesforce.com/x',
                options: { method: 'GET', headers: { Authorization: 'DPoP tok' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: true, status: 200 });
            expect(refreshAccessToken).not.toHaveBeenCalled();
            const { payload } = await decodeProof(sentHeaders(1).DPoP);
            expect(payload.nonce).toBe('n-1');
        });

        it('retries with the refreshed DPoP token and a new proof', async () => {
            const conn = createMockConnection({ id: 'c1', refreshToken: 'rt' });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(true);
            vi.mocked(refreshAccessToken).mockResolvedValue({
                success: true,
                accessToken: 'new-tok',
                tokenType: 'DPoP',
            });
            vi.mocked(globalThis.fetch)
                .mockResolvedValueOnce(mockResponse(401, ''))
                .mockResolvedValueOnce(mockResponse(200, '{}'));

            await sendMessage({
                type: 'fetch',
                url: 'https://org.my.salesforce.com/x',
                options: { method: 'GET', headers: { Authorization: 'DPoP old' } },
                connectionId: 'c1',
            });

            const retry = sentHeaders(1);
            expect(retry.Authorization).toBe('DPoP new-tok');
            const { payload } = await decodeProof(retry.DPoP);
            expect(payload.ath).toBe(await sha256Base64Url('new-tok'));
        });

        it('retries with the stored token instead of refreshing again after a rotation', async () => {
            const conn = createMockConnection({
                id: 'c1',
                accessToken: 'current',
                refreshToken: 'rt',
                tokenType: 'DPoP',
            });
            chromeMock._setStorageData({ connections: [conn] });
            vi.mocked(canReachTokenEndpoint).mockResolvedValue(true);
            vi.mocked(isReplacedAccessToken).mockReturnValueOnce(true);
            vi.mocked(globalThis.fetch)
                .mockResolvedValueOnce(mockResponse(401, ''))
                .mockResolvedValueOnce(mockResponse(200, '{}'));

            const res = await sendMessage({
                type: 'fetch',
                url: 'https://org.my.salesforce.com/x',
                options: { method: 'GET', headers: { Authorization: 'DPoP replaced' } },
                connectionId: 'c1',
            });

            expect(res).toMatchObject({ success: true });
            expect(refreshAccessToken).not.toHaveBeenCalled();
            expect(isReplacedAccessToken).toHaveBeenCalledWith('c1', 'replaced');
            expect(sentHeaders(1).Authorization).toBe('DPoP current');
        });
    });
});
