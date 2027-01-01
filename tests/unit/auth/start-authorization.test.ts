import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock } from '../mocks/chrome';

Object.assign(globalThis, { chrome: chromeMock });

// Mock dependencies
vi.mock('../../../src/lib/app-utils', () => ({
    detectLoginDomain: vi.fn(),
    buildOAuthUrl: vi
        .fn()
        .mockReturnValue('https://login.salesforce.com/services/oauth2/authorize?mock'),
}));

vi.mock('../../../src/auth/auth', () => ({
    setPendingAuth: vi.fn().mockResolvedValue(undefined),
    generateOAuthState: vi.fn().mockReturnValue('mock-state-123'),
    getOAuthCredentials: vi
        .fn()
        .mockResolvedValue({ clientId: 'default-client-id', isCustom: false }),
    CALLBACK_URL: 'https://extension-id/callback',
}));

import {
    startAuthorization,
    startAuthorizationWithLegacyOffer,
} from '../../../src/auth/start-authorization';
import {
    NO_SIGN_IN_ROUTE,
    LEGACY_SIGN_IN_OFFER,
} from '../../../src/auth/start-authorization.testing';
import { detectLoginDomain, buildOAuthUrl } from '../../../src/lib/app-utils';
import { setPendingAuth, generateOAuthState, getOAuthCredentials } from '../../../src/auth/auth';
import { createCodeChallenge } from '../../../src/auth/pkce.testing';

/** Service worker answers: proxy status, and whether the token endpoint is reachable directly */
function mockServiceWorker({ connected, reachable }: { connected: boolean; reachable: boolean }) {
    chromeMock.runtime.sendMessage.mockImplementation((message: { type: string }) =>
        Promise.resolve(
            message.type === 'checkTokenEndpoint' ? { success: true, reachable } : { connected }
        )
    );
}

describe('startAuthorization', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        chromeMock._reset();
        // Proxy connected unless a test says otherwise (DPoP and Bearer need a token route)
        chromeMock.runtime.sendMessage.mockResolvedValue({ connected: true });
    });

    describe('domain detection', () => {
        it('uses override domain when provided', async () => {
            await startAuthorization('https://test.salesforce.com', null, null);

            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                'https://test.salesforce.com',
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
            expect(detectLoginDomain).not.toHaveBeenCalled();
        });

        it('detects domain from current tab when no override', async () => {
            chromeMock.tabs.query.mockResolvedValue([
                { url: 'https://myorg.my.salesforce.com/page' },
            ]);
            vi.mocked(detectLoginDomain).mockReturnValue('https://myorg.my.salesforce.com');

            await startAuthorization(null, null, null);

            expect(detectLoginDomain).toHaveBeenCalledWith('https://myorg.my.salesforce.com/page');
            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                'https://myorg.my.salesforce.com',
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
        });

        it('falls back to login.salesforce.com when tab has no URL', async () => {
            chromeMock.tabs.query.mockResolvedValue([{ url: undefined }]);

            await startAuthorization(null, null, null);

            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                'https://login.salesforce.com',
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
        });

        it('falls back to login.salesforce.com when tab query fails', async () => {
            chromeMock.tabs.query.mockRejectedValue(new Error('No tabs'));

            await startAuthorization(null, null, null);

            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                'https://login.salesforce.com',
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
        });

        it('falls back when detectLoginDomain returns null', async () => {
            chromeMock.tabs.query.mockResolvedValue([{ url: 'https://google.com' }]);
            vi.mocked(detectLoginDomain).mockReturnValue(null as unknown as string);

            await startAuthorization(null, null, null);

            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                'https://login.salesforce.com',
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
        });
    });

    describe('flow selection', () => {
        it('uses code flow when proxy is connected', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: true });

            await startAuthorization('https://login.salesforce.com', null, null);

            expect(buildOAuthUrl).toHaveBeenCalledWith(
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(String),
                true,
                expect.any(String), // PKCE code challenge
                undefined // dpop_jkt (mock gives no thumbprint)
            );
        });

        it('uses implicit flow for a Legacy session when proxy is not connected', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });

            await startAuthorization('https://login.salesforce.com', null, null, 'Legacy');

            expect(buildOAuthUrl).toHaveBeenCalledWith(
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(String),
                false,
                undefined,
                undefined
            );
        });

        it('uses implicit flow for a Legacy session when proxy check fails', async () => {
            chromeMock.runtime.sendMessage.mockRejectedValue(new Error('No proxy'));

            await startAuthorization('https://login.salesforce.com', null, null, 'Legacy');

            expect(buildOAuthUrl).toHaveBeenCalledWith(
                expect.any(String),
                expect.any(String),
                expect.any(String),
                expect.any(String),
                false,
                undefined,
                undefined
            );
        });
    });

    describe('client ID', () => {
        it('uses override client ID when provided', async () => {
            await startAuthorization('https://login.salesforce.com', 'custom-id', null);

            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                expect.any(String),
                'custom-id',
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
            expect(getOAuthCredentials).not.toHaveBeenCalled();
        });

        it('falls back to default client ID when no override', async () => {
            await startAuthorization('https://login.salesforce.com', null, null);

            expect(getOAuthCredentials).toHaveBeenCalled();
            expect(vi.mocked(buildOAuthUrl).mock.calls[0].slice(0, 5)).toEqual([
                expect.any(String),
                'default-client-id',
                expect.any(String),
                expect.any(String),
                expect.any(Boolean),
            ]);
        });
    });

    describe('state and pending auth', () => {
        it('generates state and stores pending auth', async () => {
            await startAuthorization('https://test.salesforce.com', 'cid', 'conn-1');

            expect(generateOAuthState).toHaveBeenCalled();
            expect(setPendingAuth).toHaveBeenCalledWith({
                loginDomain: 'https://test.salesforce.com',
                clientId: 'cid',
                connectionId: 'conn-1',
                state: 'mock-state-123',
                codeVerifier: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
                sessionType: 'DPoP',
            });
        });

        it('stores null clientId when no override', async () => {
            await startAuthorization('https://login.salesforce.com', null, null);

            expect(setPendingAuth).toHaveBeenCalledWith(
                expect.objectContaining({ clientId: null, connectionId: null })
            );
        });
    });

    describe('tab creation', () => {
        it('opens OAuth URL in new tab', async () => {
            await startAuthorization('https://login.salesforce.com', null, null);

            expect(chromeMock.tabs.create).toHaveBeenCalledWith({
                url: 'https://login.salesforce.com/services/oauth2/authorize?mock',
            });
        });
    });

    describe('PKCE', () => {
        it('stores the verifier and sends its challenge in the code flow', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: true });

            await startAuthorization('https://login.salesforce.com', null, null);

            const { codeVerifier } = vi.mocked(setPendingAuth).mock.calls[0][0];
            const challenge = vi.mocked(buildOAuthUrl).mock.calls[0][5];
            expect(codeVerifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
            expect(challenge).toBe(await createCodeChallenge(codeVerifier!));
        });

        it('uses the code flow without the proxy once Salesforce site access is granted', async () => {
            mockServiceWorker({ connected: false, reachable: true });
            chromeMock.permissions.request.mockResolvedValue(true);

            await startAuthorization('https://login.salesforce.com', null, null);

            expect(chromeMock.permissions.request).toHaveBeenCalled();
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][4]).toBe(true);
            expect(vi.mocked(setPendingAuth).mock.calls[0][0].codeVerifier).toMatch(
                /^[A-Za-z0-9_-]{43}$/
            );
        });

        it('does not ask for site access when the proxy is connected', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: true });

            await startAuthorization('https://login.salesforce.com', null, null);

            expect(chromeMock.permissions.request).not.toHaveBeenCalled();
            expect(chromeMock.permissions.contains).not.toHaveBeenCalled();
        });

        it.each(['DPoP', 'Bearer'] as const)(
            'does not sign in a %s session when site access is declined',
            async sessionType => {
                chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });
                chromeMock.permissions.request.mockResolvedValue(false);

                await expect(
                    startAuthorization('https://login.salesforce.com', null, 'c1', sessionType)
                ).rejects.toThrow(NO_SIGN_IN_ROUTE);

                // No silent implicit (Bearer) sign-in that would ignore the chosen type
                expect(buildOAuthUrl).not.toHaveBeenCalled();
                expect(setPendingAuth).not.toHaveBeenCalled();
                expect(chromeMock.tabs.create).not.toHaveBeenCalled();
            }
        );

        it.each(['DPoP', 'Bearer'] as const)(
            'does not sign in a %s session when Chrome blocks granted site access',
            async sessionType => {
                // Setup
                mockServiceWorker({ connected: false, reachable: false });
                chromeMock.permissions.contains.mockResolvedValue(true);

                // Test
                const result = startAuthorization(
                    'https://login.salesforce.com',
                    null,
                    'c1',
                    sessionType
                );

                // Asserts
                await expect(result).rejects.toThrow(NO_SIGN_IN_ROUTE);
                expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
                    type: 'checkTokenEndpoint',
                    loginDomain: 'https://login.salesforce.com',
                });
                expect(chromeMock.tabs.create).not.toHaveBeenCalled();
            }
        );

        it('does not sign in directly when the reachability check fails', async () => {
            // Setup
            chromeMock.runtime.sendMessage.mockImplementation((message: { type: string }) =>
                message.type === 'checkTokenEndpoint'
                    ? Promise.reject(new Error('No service worker'))
                    : Promise.resolve({ connected: false })
            );
            chromeMock.permissions.contains.mockResolvedValue(true);

            // Test
            const result = startAuthorization('https://login.salesforce.com', null, null);

            // Asserts
            await expect(result).rejects.toThrow(NO_SIGN_IN_ROUTE);
            expect(chromeMock.tabs.create).not.toHaveBeenCalled();
        });

        it('does not check the token endpoint when site access is declined', async () => {
            // Setup
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });
            chromeMock.permissions.request.mockResolvedValue(false);

            // Test
            const result = startAuthorization('https://login.salesforce.com', null, null);

            // Asserts
            await expect(result).rejects.toThrow(NO_SIGN_IN_ROUTE);
            expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith(
                expect.objectContaining({ type: 'checkTokenEndpoint' })
            );
        });

        it('stores no verifier in the implicit flow', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });

            await startAuthorization('https://login.salesforce.com', null, null, 'Legacy');

            expect(vi.mocked(setPendingAuth).mock.calls[0][0].codeVerifier).toBeNull();
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][5]).toBeUndefined();
        });
    });

    describe('Legacy session', () => {
        it('never asks for site access and uses the implicit flow without the proxy', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });
            chromeMock.permissions.contains.mockResolvedValue(true);
            chromeMock.permissions.request.mockResolvedValue(true);

            await startAuthorization('https://login.salesforce.com', null, null, 'Legacy');

            expect(chromeMock.permissions.contains).not.toHaveBeenCalled();
            expect(chromeMock.permissions.request).not.toHaveBeenCalled();
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][4]).toBe(false);
            expect(vi.mocked(setPendingAuth).mock.calls[0][0]).toMatchObject({
                codeVerifier: null,
                sessionType: 'Legacy',
            });
        });

        it('uses the code flow through the proxy without dpop_jkt', async () => {
            chromeMock.runtime.sendMessage.mockImplementation((message: { type: string }) =>
                Promise.resolve(
                    message.type === 'getDpopJkt'
                        ? { success: true, jkt: 'thumb' }
                        : { connected: true }
                )
            );

            await startAuthorization('https://login.salesforce.com', null, null, 'Legacy');

            expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith({ type: 'getDpopJkt' });
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][4]).toBe(true);
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][6]).toBeUndefined();
            expect(vi.mocked(setPendingAuth).mock.calls[0][0].sessionType).toBe('Legacy');
        });
    });

    describe('DPoP code binding', () => {
        it('sends the service worker key thumbprint as dpop_jkt in the code flow', async () => {
            chromeMock.runtime.sendMessage.mockImplementation((message: { type: string }) =>
                Promise.resolve(
                    message.type === 'getDpopJkt'
                        ? { success: true, jkt: 'thumb' }
                        : { connected: true }
                )
            );

            await startAuthorization('https://login.salesforce.com', null, null);

            expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({ type: 'getDpopJkt' });
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][6]).toBe('thumb');
        });

        it('authorizes without dpop_jkt when the service worker has no key', async () => {
            chromeMock.runtime.sendMessage.mockImplementation((message: { type: string }) =>
                message.type === 'getDpopJkt'
                    ? Promise.reject(new Error('no key'))
                    : Promise.resolve({ connected: true })
            );

            await startAuthorization('https://login.salesforce.com', null, null);

            expect(vi.mocked(buildOAuthUrl).mock.calls[0][4]).toBe(true);
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][6]).toBeUndefined();
        });

        it('sends no dpop_jkt for a Bearer session and remembers the choice', async () => {
            chromeMock.runtime.sendMessage.mockImplementation((message: { type: string }) =>
                Promise.resolve(
                    message.type === 'getDpopJkt'
                        ? { success: true, jkt: 'thumb' }
                        : { connected: true }
                )
            );

            await startAuthorization('https://login.salesforce.com', null, 'conn-1', 'Bearer');

            expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith({ type: 'getDpopJkt' });
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][6]).toBeUndefined();
            expect(vi.mocked(setPendingAuth).mock.calls[0][0].sessionType).toBe('Bearer');
        });

        it('does not ask for a thumbprint in the implicit flow', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });

            await startAuthorization('https://login.salesforce.com', null, null, 'Legacy');

            expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalledWith({ type: 'getDpopJkt' });
        });
    });

    describe('startAuthorizationWithLegacyOffer', () => {
        const confirmMock = vi.fn();
        const alertMock = vi.fn();

        beforeEach(() => {
            confirmMock.mockReset();
            alertMock.mockReset();
            vi.stubGlobal('confirm', confirmMock);
            vi.stubGlobal('alert', alertMock);
        });

        afterEach(() => {
            vi.unstubAllGlobals();
            Object.assign(globalThis, { chrome: chromeMock });
        });

        it('signs in with the chosen session type when it can', async () => {
            const started = await startAuthorizationWithLegacyOffer(
                'https://login.salesforce.com',
                null,
                'c1',
                'DPoP'
            );

            expect(started).toBe(true);
            expect(confirmMock).not.toHaveBeenCalled();
            expect(vi.mocked(setPendingAuth).mock.calls[0][0].sessionType).toBe('DPoP');
        });

        it('offers a Legacy sign-in when DPoP has no route, and signs in with it', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });
            confirmMock.mockReturnValue(true);

            const started = await startAuthorizationWithLegacyOffer(
                'https://login.salesforce.com',
                'cid',
                'c1',
                'DPoP'
            );

            expect(started).toBe(true);
            expect(confirmMock).toHaveBeenCalledWith(LEGACY_SIGN_IN_OFFER);
            expect(setPendingAuth).toHaveBeenCalledTimes(1);
            expect(vi.mocked(setPendingAuth).mock.calls[0][0]).toMatchObject({
                clientId: 'cid',
                connectionId: 'c1',
                sessionType: 'Legacy',
            });
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][4]).toBe(false);
            expect(chromeMock.tabs.create).toHaveBeenCalledTimes(1);
        });

        it('offers a Legacy sign-in when Chrome blocks granted site access', async () => {
            // Setup: a 2.5.7 user re-authorizing under an admin policy that blocks Salesforce
            mockServiceWorker({ connected: false, reachable: false });
            chromeMock.permissions.contains.mockResolvedValue(true);
            confirmMock.mockReturnValue(true);

            // Test
            const started = await startAuthorizationWithLegacyOffer(
                'https://login.salesforce.com',
                null,
                'c1',
                'DPoP'
            );

            // Asserts
            expect(started).toBe(true);
            expect(confirmMock).toHaveBeenCalledWith(LEGACY_SIGN_IN_OFFER);
            expect(vi.mocked(setPendingAuth).mock.calls[0][0].sessionType).toBe('Legacy');
            expect(vi.mocked(buildOAuthUrl).mock.calls[0][4]).toBe(false);
            expect(chromeMock.tabs.create).toHaveBeenCalledTimes(1);
        });

        it('does nothing when the Legacy offer is declined', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });
            confirmMock.mockReturnValue(false);

            const started = await startAuthorizationWithLegacyOffer(
                'https://login.salesforce.com',
                null,
                'c1',
                'Bearer'
            );

            expect(started).toBe(false);
            expect(setPendingAuth).not.toHaveBeenCalled();
            expect(chromeMock.tabs.create).not.toHaveBeenCalled();
            expect(alertMock).not.toHaveBeenCalled();
        });

        it('shows other errors without offering Legacy', async () => {
            vi.mocked(getOAuthCredentials).mockRejectedValueOnce(new Error('boom'));

            const started = await startAuthorizationWithLegacyOffer(null, null, null, 'DPoP');

            expect(started).toBe(false);
            expect(confirmMock).not.toHaveBeenCalled();
            expect(alertMock).toHaveBeenCalledWith('boom');
        });

        it('keeps the no-route message for direct callers', async () => {
            chromeMock.runtime.sendMessage.mockResolvedValue({ connected: false });

            await expect(
                startAuthorization('https://login.salesforce.com', null, null)
            ).rejects.toThrow(NO_SIGN_IN_ROUTE);
        });
    });
});
