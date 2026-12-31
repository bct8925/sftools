/**
 * Overlapping changes to the saved Connections
 *
 * Test IDs: CS-U-001 through CS-U-010
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { chromeMock } from '../mocks/chrome';
import { interleaveStorage } from '../mocks/interleaved-storage';
import { createMockConnection } from '../mocks/salesforce';
import type { SalesforceConnection } from '../../../src/types/salesforce';

vi.mock('../../../src/background/native-messaging', () => ({
    isProxyConnected: vi.fn().mockReturnValue(true),
    sendProxyRequest: vi.fn(),
}));
vi.mock('../../../src/background/debug', () => ({ debugInfo: vi.fn() }));
vi.mock('../../../src/auth/oauth-credentials', () => ({
    getOAuthCredentials: vi.fn().mockResolvedValue({ clientId: 'client' }),
}));

import {
    addConnection,
    updateConnection,
    removeConnection,
    migrateFromSingleConnection,
} from '../../../src/auth/auth';
import { refreshAccessToken, updateConnectionToken } from '../../../src/background/auth';
import { sendProxyRequest } from '../../../src/background/native-messaging';

const mockSendProxyRequest = vi.mocked(sendProxyRequest);

function seed(...ids: string[]): SalesforceConnection[] {
    const connections = ids.map(id =>
        createMockConnection({ id, accessToken: `${id}-access`, refreshToken: `${id}-refresh` })
    );
    chromeMock._setStorageData({ connections });
    return connections;
}

function stored(): SalesforceConnection[] {
    return chromeMock._getStorageData().connections as SalesforceConnection[];
}

/** Hold the token endpoint's answer until the test sends it */
function holdTokenRequest() {
    let answer!: (response: unknown) => void;
    mockSendProxyRequest.mockReturnValueOnce(new Promise(resolve => (answer = resolve)) as never);
    return {
        sent: () => vi.waitFor(() => expect(mockSendProxyRequest).toHaveBeenCalled()),
        succeed: () =>
            answer({
                success: true,
                data: JSON.stringify({ access_token: 'late', refresh_token: 'late-refresh' }),
            }),
        fail: () => answer({ success: false, data: '{"error":"invalid_grant"}' }),
    };
}

const signIn = { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' };

describe('saved Connections under overlap', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(console, 'error').mockImplementation(() => {});
        interleaveStorage();
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('CS-U-001: keeps a token save that overlaps a page update', async () => {
        seed('a');

        await Promise.all([
            updateConnection('a', { label: 'Renamed' }),
            updateConnectionToken('a', 'new-access', { refreshToken: 'new-refresh' }),
        ]);

        expect(stored()[0]).toMatchObject({
            label: 'Renamed',
            accessToken: 'new-access',
            refreshToken: 'new-refresh',
        });
    });

    it('CS-U-002: keeps both tokens when two Connections refresh at once', async () => {
        const [a, b] = seed('a', 'b');
        mockSendProxyRequest.mockImplementation((async ({ body }: { body: string }) => {
            const spent = new URLSearchParams(body).get('refresh_token');
            return {
                success: true,
                data: JSON.stringify({ access_token: `${spent}-2` }),
            };
        }) as never);

        await Promise.all([refreshAccessToken(a), refreshAccessToken(b)]);

        expect(stored().map(c => c.accessToken)).toEqual(['a-refresh-2', 'b-refresh-2']);
    });

    it('CS-U-003: keeps both Connections added at once', async () => {
        seed();
        const add = (name: string) =>
            addConnection({ instanceUrl: `https://${name}.example.com`, accessToken: name });

        await Promise.all([add('a'), add('b')]);

        expect(stored().map(c => c.accessToken)).toEqual(['a', 'b']);
    });

    it('CS-U-004: leaves a Connection removed during its refresh removed', async () => {
        const [a] = seed('a', 'b');
        const token = holdTokenRequest();
        const refresh = refreshAccessToken(a);
        await token.sent();

        token.succeed();
        await Promise.all([removeConnection('a'), refresh]);

        expect(stored().map(c => c.id)).toEqual(['b']);
    });

    it('CS-U-005: keeps a removal that overlaps a token save', async () => {
        seed('a', 'b');

        await Promise.all([updateConnectionToken('a', 'new'), removeConnection('b')]);

        expect(stored().map(c => [c.id, c.accessToken])).toEqual([['a', 'new']]);
    });

    it('CS-U-006: does not hold up other changes while a token request is in flight', async () => {
        const [a] = seed('a');
        const token = holdTokenRequest();
        const refresh = refreshAccessToken(a);
        await token.sent();

        await updateConnection('a', { label: 'Renamed' });

        expect(stored()[0].label).toBe('Renamed');
        token.succeed();
        await refresh;
    });

    it('CS-U-007: keeps a sign-in that finished while an older refresh was in flight', async () => {
        const [a] = seed('a');
        const token = holdTokenRequest();
        const refresh = refreshAccessToken(a);
        await token.sent();
        await updateConnection('a', signIn);

        token.succeed();

        expect(await refresh).toEqual({
            success: true,
            accessToken: 'signed-in',
            tokenType: 'Bearer',
        });
        expect(stored()[0]).toMatchObject(signIn);
    });

    it('CS-U-008: answers with the sign-in when the older refresh then fails', async () => {
        const [a] = seed('a');
        const token = holdTokenRequest();
        const refresh = refreshAccessToken(a);
        await token.sent();
        await updateConnection('a', signIn);

        token.fail();

        expect(await refresh).toMatchObject({ success: true, accessToken: 'signed-in' });
    });

    it('CS-U-009: still reports a refresh that fails with no newer sign-in', async () => {
        const [a] = seed('a');
        mockSendProxyRequest.mockResolvedValue({
            success: false,
            data: '{"error":"invalid_grant"}',
        } as never);

        expect(await refreshAccessToken(a)).toEqual({ success: false, error: 'invalid_grant' });
    });

    it('CS-U-010: migrates once when two pages open at the same time', async () => {
        chromeMock._setStorageData({
            accessToken: 'old',
            instanceUrl: 'https://org.example.com',
        });

        const migrated = await Promise.all([
            migrateFromSingleConnection(),
            migrateFromSingleConnection(),
        ]);

        expect(migrated).toEqual([true, false]);
        expect(stored()).toHaveLength(1);
    });
});
