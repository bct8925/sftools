// Supports the authorization code flow (via the proxy, or directly with Salesforce site
// access) and the implicit flow (fallback when neither is available)

import {
    addConnection,
    findConnectionByInstance,
    updateConnection,
    getOAuthCredentials,
    validateOAuthState,
    setActiveConnection,
    getSessionType,
} from '../../auth/auth';
import { escapeHtml } from '../../lib/text-utils';
import { smartFetch } from '../../api/fetch';
import type { SalesforceConnection, TokenType, UserInfo } from '../../types/salesforce';

interface _PendingAuth {
    loginDomain?: string;
    clientId?: string | null;
    connectionId?: string | null;
    state?: string;
}

interface TokenExchangeResponse {
    success: boolean;
    instanceUrl?: string;
    accessToken?: string;
    refreshToken?: string;
    tokenType?: TokenType;
    error?: string;
}

const statusEl = document.getElementById('status')!;

// Check for authorization code (code flow) in query params
const queryParams = new URLSearchParams(window.location.search);
const authCode = queryParams.get('code');
const error = queryParams.get('error');
const errorDescription = queryParams.get('error_description');
const stateFromQuery = queryParams.get('state');

// Check for access token (implicit flow) in hash
const hashParams = new URLSearchParams(window.location.hash.substring(1));
const hashAccessToken = hashParams.get('access_token');
const hashInstanceUrl = hashParams.get('instance_url');
const stateFromHash = hashParams.get('state');

const oauthState = stateFromQuery || stateFromHash;

if (error) {
    // LADR: OAuth error - escape to prevent XSS
    statusEl.innerHTML = `<span class="error">Authorization denied: ${escapeHtml(explainAuthError(errorDescription || error))}</span>`;
} else if (authCode) {
    handleCodeFlow(authCode, oauthState);
} else if (hashAccessToken && hashInstanceUrl) {
    handleImplicitFlow(hashAccessToken, hashInstanceUrl, oauthState);
} else {
    statusEl.innerHTML =
        '<span class="error">No authorization response received.</span><br>Please try authorizing again.';
}

/**
 * Explain errors from apps that require DPoP when a Bearer session was requested
 * (Salesforce: "missing required dpop_jkt for code binding")
 */
function explainAuthError(message: string): string {
    if (!/dpop/i.test(message)) return message;
    return (
        `${message}. This app requires DPoP sessions. In sftools Settings, edit the connection ` +
        'and set Session type to DPoP, or use a client ID whose app allows Bearer sessions.'
    );
}

/**
 * Handle authorization code flow - the service worker exchanges the code for tokens
 */
async function handleCodeFlow(code: string, state: string | null): Promise<void> {
    statusEl.innerText = 'Validating authorization...';

    try {
        if (!state) {
            statusEl.innerHTML =
                '<span class="error">Missing authorization state parameter.</span><br>Please try authorizing again.';
            return;
        }

        const CALLBACK_URL = 'https://sftools.dev/callback';

        // Validate state parameter for CSRF protection
        const { valid, pendingAuth } = await validateOAuthState(state);
        if (!valid) {
            statusEl.innerHTML =
                '<span class="error">Invalid or expired authorization state.</span><br>Please try authorizing again.';
            return;
        }

        const loginDomain = pendingAuth?.loginDomain || 'https://login.salesforce.com';

        const clientId = pendingAuth?.clientId ?? (await getOAuthCredentials()).clientId;

        const response = (await chrome.runtime.sendMessage({
            type: 'tokenExchange',
            code,
            redirectUri: CALLBACK_URL,
            loginDomain,
            clientId,
            codeVerifier: pendingAuth?.codeVerifier ?? undefined,
            useDpop: getSessionType(pendingAuth) === 'DPoP',
            // Legacy sessions reach the token endpoint only through the proxy
            proxyOnly: getSessionType(pendingAuth) === 'Legacy',
        })) as TokenExchangeResponse;

        if (response.success && response.instanceUrl && response.accessToken) {
            // LADR: Derive loginDomain from instanceUrl if auto-detect was used (null loginDomain)
            // The instanceUrl is the My Domain URL, which is what we want for future re-auths
            const savedLoginDomain =
                pendingAuth?.loginDomain || deriveLoginDomain(response.instanceUrl);

            // Add or update connection, preserving custom clientId
            await addOrUpdateConnection(
                {
                    instanceUrl: response.instanceUrl,
                    accessToken: response.accessToken,
                    refreshToken: response.refreshToken || null,
                    tokenType: response.tokenType ?? 'Bearer',
                    sessionType: pendingAuth?.sessionType,
                    loginDomain: savedLoginDomain,
                    clientId: pendingAuth?.clientId || null,
                },
                pendingAuth?.connectionId || null
            );

            statusEl.innerText = 'Connection saved. You can close this tab.';
            setTimeout(() => window.close(), 1000);
        } else {
            statusEl.innerHTML = `<span class="error">Token exchange failed: ${escapeHtml(explainAuthError(response.error || 'Unknown error'))}</span>`;
        }
    } catch (err) {
        statusEl.innerHTML = `<span class="error">Error: ${escapeHtml((err as Error).message)}</span>`;
    }
}

async function handleImplicitFlow(
    accessToken: string,
    instanceUrl: string,
    state: string | null
): Promise<void> {
    statusEl.innerText = 'Validating authorization...';

    try {
        if (!state) {
            statusEl.innerHTML =
                '<span class="error">Missing authorization state parameter.</span><br>Please try authorizing again.';
            return;
        }

        // Validate state parameter for CSRF protection
        const { valid, pendingAuth } = await validateOAuthState(state);
        if (!valid) {
            statusEl.innerHTML =
                '<span class="error">Invalid or expired authorization state.</span><br>Please try authorizing again.';
            return;
        }

        // LADR: Derive loginDomain from instanceUrl if auto-detect was used (null loginDomain)
        // The instanceUrl is the My Domain URL, which is what we want for future re-auths
        const loginDomain = pendingAuth?.loginDomain || deriveLoginDomain(instanceUrl);

        // Add or update connection, preserving custom clientId
        await addOrUpdateConnection(
            {
                instanceUrl: instanceUrl,
                accessToken: accessToken,
                refreshToken: null, // No refresh token in implicit flow
                tokenType: 'Bearer',
                sessionType: pendingAuth?.sessionType,
                loginDomain: loginDomain,
                clientId: pendingAuth?.clientId || null,
            },
            pendingAuth?.connectionId || null
        );

        statusEl.innerText = 'Connection saved. You can close this tab.';
        setTimeout(() => window.close(), 1000);
    } catch (err) {
        statusEl.innerHTML = `<span class="error">Error storing tokens: ${escapeHtml((err as Error).message)}</span>`;
    }
}

/**
 * For My Domain orgs, the instanceUrl is the login URL
 */
function deriveLoginDomain(instanceUrl: string): string {
    if (!instanceUrl) return 'https://login.salesforce.com';

    try {
        const url = new URL(instanceUrl);
        // My Domain URLs like https://mycompany.my.salesforce.com can be used directly
        if (
            url.hostname.includes('.my.salesforce.com') ||
            url.hostname.includes('.sandbox.my.salesforce.com')
        ) {
            return url.origin;
        }
    } catch {
        // Invalid URL, use default
    }

    return 'https://login.salesforce.com';
}

/**
 * Returns username or null if fetch fails
 */
async function fetchUsername(
    instanceUrl: string,
    accessToken: string,
    tokenType: TokenType
): Promise<string | null> {
    try {
        // LADR: Uses smartFetch instead of salesforceRequest because the connection is not yet
        // stored — there is no active connection for salesforceRequest to authenticate against.
        // We must pass the access token manually here.
        const response = await smartFetch(`${instanceUrl}/services/oauth2/userinfo`, {
            headers: {
                // The host adds the DPoP proof for DPoP-bound tokens
                Authorization: `${tokenType} ${accessToken}`,
            },
        });

        if (!response.success) {
            console.warn('Failed to fetch user info:', response.status);
            return null;
        }

        const userInfo = JSON.parse(response.data || '{}') as UserInfo;
        return userInfo.preferred_username || null;
    } catch (error) {
        console.warn('Error fetching username:', error);
        return null;
    }
}

/**
 * @param existingConnectionId - If re-authorizing, the connection ID to update
 */
async function addOrUpdateConnection(
    data: Partial<SalesforceConnection> & {
        instanceUrl: string;
        accessToken: string;
        refreshToken: string | null;
        tokenType: TokenType;
        loginDomain: string;
        clientId: string | null;
    },
    existingConnectionId: string | null = null
): Promise<void> {
    if (existingConnectionId) {
        await updateConnection(existingConnectionId, {
            accessToken: data.accessToken,
            refreshToken: data.refreshToken,
            tokenType: data.tokenType,
            ...(data.sessionType && { sessionType: data.sessionType }),
            loginDomain: data.loginDomain,
            clientId: data.clientId,
        });
    } else {
        const existing = await findConnectionByInstance(data.instanceUrl);

        if (existing) {
            await updateConnection(existing.id, {
                accessToken: data.accessToken,
                // LADR: A new token type means a new key binding, so an old refresh token can't
                // carry over
                refreshToken:
                    data.refreshToken ||
                    (data.tokenType === (existing.tokenType ?? 'Bearer')
                        ? existing.refreshToken
                        : null),
                tokenType: data.tokenType,
                ...(data.sessionType && { sessionType: data.sessionType }),
                loginDomain: data.loginDomain || existing.loginDomain,
                clientId: data.clientId ?? existing.clientId,
            });
        } else {
            const username = await fetchUsername(
                data.instanceUrl,
                data.accessToken,
                data.tokenType
            );

            const newConnection = await addConnection({
                ...data,
                username: username || undefined,
            });

            // LADR: Set as active connection so user sees the newly connected org
            setActiveConnection(newConnection);
        }
    }
}
