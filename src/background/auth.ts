// Backend Auth Module for sftools Chrome Extension
// Handles OAuth token exchange and refresh in the service worker

import { changeConnection } from '../auth/connection-store';
import { getOAuthCredentials } from '../auth/oauth-credentials';
import type { SalesforceConnection, TokenType } from '../types/salesforce';
import { hasHostAccess } from '../lib/host-access';
import { isProxyConnected, sendProxyRequest } from './native-messaging';
import { sendThroughProxy } from './proxy-route';
import { debugInfo } from './debug';
import { createDpopProof, getDpopJkt, handleDpopNonce, normalizeTokenType } from './dpop';

const NO_TOKEN_ROUTE =
    'Proxy not connected and no Salesforce site access. Connect the proxy or sign in again to allow access.';
const NO_PROXY_ROUTE =
    'Proxy not connected. Legacy sessions reach the token endpoint only through the proxy.';
const DIRECT_BLOCKED =
    'Chrome blocked the request to Salesforce even though site access is granted (an admin ' +
    'policy can do this). Connect the proxy, or use the Legacy session type.';
const NO_ROUTE_WORKED =
    'Neither the proxy nor Chrome could reach Salesforce. Check your network connection.';

interface TokenExchangeSuccess {
    success: true;
    accessToken: string;
    refreshToken: string;
    instanceUrl: string;
    loginDomain: string;
    tokenType: TokenType;
    [key: string]: unknown;
}

interface TokenExchangeError {
    success: false;
    error: string;
    [key: string]: unknown;
}

type TokenExchangeResult = TokenExchangeSuccess | TokenExchangeError;

interface TokenRefreshSuccess {
    success: true;
    accessToken: string;
    tokenType: TokenType;
}

interface TokenRefreshError {
    success: false;
    error: string;
}

type TokenRefreshResult = TokenRefreshSuccess | TokenRefreshError;

interface ProxyRestResponse {
    success: boolean;
    status?: number;
    headers?: Record<string, string>;
    data: string;
    error?: string;
}

interface TokenResponseBody {
    access_token?: string;
    refresh_token?: string;
    instance_url?: string;
    token_type?: string;
    error_description?: string;
    error?: string;
}

/**
 * True when the token endpoint can be reached: through the proxy, or directly with
 * granted Salesforce host access (no CORS). proxyOnly (Legacy sessions) skips the direct route.
 */
export async function canReachTokenEndpoint(
    loginDomain: string,
    proxyOnly = false
): Promise<boolean> {
    if (isProxyConnected()) return true;
    return !proxyOnly && hasHostAccess(`${loginDomain}/services/oauth2/token`);
}

/**
 * True when a direct request to the token endpoint gets any answer. Granted site access can
 * still be blocked (an admin runtime_blocked_hosts policy), and the fetch then throws, so
 * sign-in checks this before choosing the direct route over the Legacy one.
 */
export async function isTokenEndpointReachable(loginDomain: string): Promise<boolean> {
    try {
        await fetch(`${loginDomain}/services/oauth2/token`, { method: 'HEAD' });
        return true;
    } catch {
        return false;
    }
}

/**
 * Send a token request through the proxy, and directly only when that is allowed and the
 * proxy never sent it: sign-in codes and refresh tokens are single-use.
 * Site access is checked here because a direct request without it can still reach
 * Salesforce and use up the code or token, while CORS hides the answer.
 */
async function sendTokenRequest(
    tokenUrl: string,
    headers: Record<string, string>,
    body: string,
    proxyOnly: boolean
): Promise<ProxyRestResponse> {
    const request = { url: tokenUrl, method: 'POST', headers, body };
    const canSendDirectly = !proxyOnly && (await hasHostAccess(tokenUrl));
    if (!canSendDirectly) {
        return (await sendProxyRequest({ type: 'rest', ...request })) as ProxyRestResponse;
    }

    const proxyResponse = await sendThroughProxy(request);
    return (proxyResponse as ProxyRestResponse | null) ?? sendDirectly(tokenUrl, headers, body);
}

async function sendDirectly(
    tokenUrl: string,
    headers: Record<string, string>,
    body: string
): Promise<ProxyRestResponse> {
    // Direct from the service worker: needs granted host access to skip CORS
    let response: Response;
    try {
        response = await fetch(tokenUrl, { method: 'POST', headers, body });
    } catch {
        // Granted site access can still be blocked, e.g. by an admin runtime_blocked_hosts policy
        throw new Error(isProxyConnected() ? NO_ROUTE_WORKED : DIRECT_BLOCKED);
    }
    const responseHeaders: Record<string, string> = {};
    response.headers.forEach((value, key) => {
        responseHeaders[key.toLowerCase()] = value;
    });
    return {
        success: response.ok,
        status: response.status,
        headers: responseHeaders,
        data: await response.text(),
        ...(!response.ok && { error: `HTTP ${response.status}` }),
    };
}

/**
 * dpop_jkt for /authorize: the thumbprint of the key that will sign the token request's
 * DPoP proof. Null when no key is available (the token request then gets a Bearer token).
 */
export async function getAuthorizationDpopJkt(): Promise<string | null> {
    try {
        return await getDpopJkt();
    } catch (error) {
        console.warn('DPoP key unavailable, authorizing without dpop_jkt:', error);
        return null;
    }
}

/**
 * POST to the Salesforce token endpoint, through the proxy or directly.
 * With useDpop, sends a DPoP proof (Salesforce then issues DPoP-bound tokens) and retries
 * once when the server asks for a DPoP nonce. Without it, the tokens are Bearer.
 */
async function postTokenRequest(
    tokenUrl: string,
    params: Record<string, string>,
    useDpop: boolean,
    proxyOnly: boolean
): Promise<ProxyRestResponse> {
    const body = new URLSearchParams(params).toString();
    for (let attempt = 0; ; attempt++) {
        const headers: Record<string, string> = {
            'Content-Type': 'application/x-www-form-urlencoded',
        };
        if (useDpop) {
            try {
                headers.DPoP = await createDpopProof({ method: 'POST', url: tokenUrl });
            } catch (error) {
                // Without a key the server issues a Bearer token, which still works unless
                // the connected app requires DPoP
                console.warn('DPoP proof unavailable, requesting a Bearer token:', error);
            }
        }

        const response = await sendTokenRequest(tokenUrl, headers, body, proxyOnly);

        const retry =
            attempt === 0 &&
            !response.success &&
            handleDpopNonce(tokenUrl, response.status ?? 0, response.headers, response.data);
        if (!retry) return response;
        debugInfo('Token endpoint asked for a DPoP nonce, retrying');
    }
}

function parseTokenError(response: ProxyRestResponse, fallback: string): string {
    let errorMsg = response.error || fallback;
    if (response.data) {
        try {
            const errData = JSON.parse(response.data) as TokenResponseBody;
            errorMsg = errData.error_description || errData.error || errorMsg;
        } catch {
            errorMsg = response.data.substring(0, 200) || errorMsg;
        }
    }
    return errorMsg;
}

/**
 * Exchange authorization code for tokens
 * Returns token data for the callback page to handle storage
 * @param codeVerifier - PKCE code verifier for the code challenge sent to /authorize
 * @param useDpop - request DPoP-bound tokens (default); false for a Bearer session
 * @param proxyOnly - Legacy session: only through the proxy, never directly
 */
export async function exchangeCodeForTokens(
    code: string,
    redirectUri: string,
    loginDomain: string,
    clientId: string,
    codeVerifier?: string,
    useDpop = true,
    proxyOnly = false
): Promise<TokenExchangeResult> {
    const normalizedDomain = loginDomain || 'https://login.salesforce.com';
    if (!(await canReachTokenEndpoint(normalizedDomain, proxyOnly))) {
        return { success: false, error: proxyOnly ? NO_PROXY_ROUTE : NO_TOKEN_ROUTE };
    }

    try {
        const tokenUrl = `${normalizedDomain}/services/oauth2/token`;

        const params: Record<string, string> = {
            grant_type: 'authorization_code',
            client_id: clientId,
            code: code,
            redirect_uri: redirectUri,
        };
        if (codeVerifier) params.code_verifier = codeVerifier;

        const response = await postTokenRequest(tokenUrl, params, useDpop, proxyOnly);

        if (!response.success) {
            return {
                success: false,
                error: parseTokenError(response, 'Token exchange request failed'),
            };
        }

        const tokenData = JSON.parse(response.data) as TokenResponseBody;

        if (tokenData.access_token) {
            debugInfo('OAuth token exchange successful');
            return {
                success: true,
                accessToken: tokenData.access_token,
                refreshToken: tokenData.refresh_token || '',
                instanceUrl: tokenData.instance_url || '',
                loginDomain: normalizedDomain,
                tokenType: normalizeTokenType(tokenData.token_type),
            };
        }
        return {
            success: false,
            error: tokenData.error_description || tokenData.error || 'Token exchange failed',
        };
    } catch (error) {
        return { success: false, error: (error as Error).message };
    }
}

// Track refresh promises per connection to prevent concurrent refreshes
const refreshPromises = new Map<string, Promise<TokenRefreshResult>>();

// Access token each connection had before its last refresh
const replacedAccessTokens = new Map<string, string>();

/**
 * True when the token is one a refresh already replaced for this connection,
 * so a request that failed with it should retry with the stored token instead of
 * refreshing again (which would reuse a rotated refresh token)
 */
export function isReplacedAccessToken(connectionId: string, accessToken: string): boolean {
    return replacedAccessTokens.get(connectionId) === accessToken;
}

async function getStoredConnection(connectionId: string): Promise<SalesforceConnection | null> {
    const { connections } = await chrome.storage.local.get(['connections']);
    return (
        (connections as SalesforceConnection[] | undefined)?.find(c => c.id === connectionId) ??
        null
    );
}

/** True when the saved refresh token isn't the one the refresh used: a sign-in replaced it */
function isSignedInSince(saved: SalesforceConnection, usedRefreshToken: string): boolean {
    return saved.refreshToken !== usedRefreshToken;
}

/**
 * Refresh the access token for a specific connection.
 * Uses mutex pattern per connection to prevent concurrent refreshes.
 * Goes through the proxy, or directly as sendTokenRequest allows.
 *
 * Salesforce refresh token rotation makes each refresh token single-use: reusing an old
 * one revokes every token for the connection. So the refresh reads the newest refresh
 * token from storage and saves the rotated tokens before releasing the mutex.
 *
 * A sign-in that finishes while the refresh is in flight wins: its tokens stay saved and
 * are the ones returned.
 */
export function refreshAccessToken(connection: SalesforceConnection): Promise<TokenRefreshResult> {
    if (!connection || !connection.id) {
        return Promise.resolve({ success: false, error: 'No connection provided' });
    }

    // Check for existing refresh in progress for this connection
    if (refreshPromises.has(connection.id)) {
        return refreshPromises.get(connection.id)!;
    }

    const promise = (async (): Promise<TokenRefreshResult> => {
        try {
            const current = (await getStoredConnection(connection.id)) ?? connection;
            if (!current.refreshToken) {
                return { success: false, error: 'No refresh token available' };
            }

            const loginDomain = current.loginDomain || 'https://login.salesforce.com';
            // Legacy sessions keep the pre-DPoP behavior: refresh only through the proxy
            const proxyOnly = current.sessionType === 'Legacy';
            if (!(await canReachTokenEndpoint(loginDomain, proxyOnly))) {
                return { success: false, error: proxyOnly ? NO_PROXY_ROUTE : NO_TOKEN_ROUTE };
            }

            const tokenUrl = `${loginDomain}/services/oauth2/token`;
            // Use connection's clientId if set, otherwise fall back to default
            const { clientId } = await getOAuthCredentials(connection.id);

            // Refresh keeps the connection's binding: a DPoP-bound refresh token needs a
            // proof, and a Bearer one gets none, so a Bearer session never turns into DPoP
            const response = await postTokenRequest(
                tokenUrl,
                {
                    grant_type: 'refresh_token',
                    client_id: clientId,
                    refresh_token: current.refreshToken,
                },
                current.tokenType === 'DPoP',
                proxyOnly
            );

            const usedRefreshToken = current.refreshToken;
            if (!response.success) {
                // A sign-in can revoke the old token, so the failure no longer matters
                const signedIn = await getStoredConnection(connection.id);
                if (signedIn && isSignedInSince(signedIn, usedRefreshToken)) {
                    return {
                        success: true,
                        accessToken: signedIn.accessToken,
                        tokenType: signedIn.tokenType ?? 'Bearer',
                    };
                }

                const error = parseTokenError(response, 'Refresh failed');
                console.error('Token refresh request failed:', error);
                return { success: false, error };
            }

            const tokenData = JSON.parse(response.data) as TokenResponseBody;

            if (tokenData.access_token) {
                debugInfo('Token refreshed successfully for connection:', connection.id);
                const tokenType = normalizeTokenType(tokenData.token_type);
                replacedAccessTokens.set(connection.id, current.accessToken);
                const saved = await updateConnectionToken(connection.id, tokenData.access_token, {
                    refreshToken: tokenData.refresh_token,
                    tokenType,
                    usedRefreshToken,
                });
                return {
                    success: true,
                    accessToken: saved?.accessToken ?? tokenData.access_token,
                    tokenType: saved?.tokenType ?? tokenType,
                };
            }
            return { success: false, error: tokenData.error_description || 'Refresh failed' };
        } catch (error) {
            console.error('Token refresh error:', error);
            return { success: false, error: (error as Error).message };
        } finally {
            refreshPromises.delete(connection.id);
        }
    })();

    refreshPromises.set(connection.id, promise);
    return promise;
}

/**
 * Update a specific connection's access token in storage
 * @param refresh - rotated refresh token and token type from a refresh response, if any, and
 *   the refresh token it used: nothing is saved over a sign-in that replaced that one
 * @returns the Connection as saved, or null when it was removed
 */
export function updateConnectionToken(
    connectionId: string,
    accessToken: string,
    refresh: { refreshToken?: string; tokenType?: TokenType; usedRefreshToken?: string } = {}
): Promise<SalesforceConnection | null> {
    return changeConnection(connectionId, saved => {
        if (refresh.usedRefreshToken && isSignedInSince(saved, refresh.usedRefreshToken)) {
            return null;
        }

        return {
            ...saved,
            accessToken,
            ...(refresh.refreshToken && { refreshToken: refresh.refreshToken }),
            ...(refresh.tokenType && { tokenType: refresh.tokenType }),
            lastUsedAt: Date.now(),
        };
    });
}

/**
 * Clear all auth tokens from storage and broadcast expiration
 */
export async function clearAuthTokens(): Promise<void> {
    await chrome.storage.local.remove([
        'accessToken',
        'refreshToken',
        'instanceUrl',
        'loginDomain',
    ]);
    chrome.runtime.sendMessage({ type: 'authExpired' }).catch(() => {
        /* ignore */
    });
}
