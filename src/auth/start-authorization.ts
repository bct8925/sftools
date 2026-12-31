import { detectLoginDomain, buildOAuthUrl } from '../lib/app-utils';
import { getPlatform } from '../platform';
import { LOGIN_ORG } from '../platform/protocol';
import { ensureSalesforceHostAccess } from '../lib/host-access';
import type { SessionType } from '../types/salesforce';
import { setPendingAuth, generateOAuthState, getOAuthCredentials, CALLBACK_URL } from './auth';
import { generatePkcePair } from './pkce';

export const NO_SIGN_IN_ROUTE =
    'DPoP and Bearer sessions need the proxy or Salesforce site access that Chrome does not ' +
    'block. Connect the proxy, allow site access when Chrome asks, or choose the Legacy ' +
    'session type.';

/** Thrown by startAuthorization when a DPoP or Bearer session can't reach the token endpoint */
class NoSignInRouteError extends Error {
    constructor() {
        super(NO_SIGN_IN_ROUTE);
        this.name = 'NoSignInRouteError';
    }
}

/** Question asked instead of NO_SIGN_IN_ROUTE when a sign-in button can switch to Legacy */
export const LEGACY_SIGN_IN_OFFER =
    'DPoP and Bearer sessions need the proxy or Salesforce site access, and neither is ' +
    'available (Chrome may block site access by policy).\n\nSign in with a Legacy session instead? It is a Bearer session that ' +
    "doesn't need site access (without the proxy it has no automatic refresh).";

/**
 * @param overrideLoginDomain - Login domain to use, or null to auto-detect from current tab
 * @param overrideClientId - Custom client ID, or null to use default
 * @param connectionId - Connection ID if re-authorizing existing connection
 * @param sessionType - DPoP (default), Bearer (no DPoP binding or proof), or Legacy
 *   (Bearer without Salesforce site access: code flow only through the proxy, else implicit)
 * @throws Error(NO_SIGN_IN_ROUTE) for DPoP and Bearer without the proxy or site access; only
 *   Legacy falls back to the implicit flow, so a session type change can't silently not apply
 */
export async function startAuthorization(
    overrideLoginDomain: string | null,
    overrideClientId: string | null,
    connectionId: string | null,
    sessionType: SessionType = 'DPoP'
): Promise<void> {
    // LADR: VS Code: authorization belongs to the sf CLI (`sf org login web` in the extension host)
    if (!getPlatform().capabilities.oauth) {
        await getPlatform().sendMessage({
            type: LOGIN_ORG,
            loginUrl: overrideLoginDomain,
            connectionId,
        });
        return;
    }

    let loginDomain = overrideLoginDomain;
    if (!loginDomain) {
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab?.url) {
                loginDomain = detectLoginDomain(tab.url);
            }
        } catch {
            // Ignore tab query errors
        }
        if (!loginDomain) {
            loginDomain = 'https://login.salesforce.com';
        }
    }

    // LADR: Code flow needs the token endpoint: through the proxy, or directly once the user has
    // granted Salesforce host access. Only Legacy falls back to the implicit flow, and it
    // never uses site access (it may be granted but blocked, e.g. by browser policy).
    let useCodeFlow = false;
    try {
        const proxyStatus = await chrome.runtime.sendMessage({ type: 'checkProxyConnection' });
        useCodeFlow = proxyStatus?.connected ?? false;
    } catch {
        // Proxy not available
    }
    if (!useCodeFlow && sessionType !== 'Legacy') {
        useCodeFlow = await canSignInDirectly(loginDomain);
        if (!useCodeFlow) throw new NoSignInRouteError();
    }

    const clientId = overrideClientId ?? (await getOAuthCredentials()).clientId;

    // Generate state parameter for CSRF protection
    const state = generateOAuthState();

    // PKCE: the verifier stays in pending auth until the callback exchanges the code
    const pkce = useCodeFlow ? await generatePkcePair() : null;

    // LADR: DPoP: bind the code to the service worker's DPoP key (required when the app requires
    // DPoP)
    let dpopJkt: string | undefined;
    if (useCodeFlow && sessionType === 'DPoP') {
        try {
            const response = await chrome.runtime.sendMessage({ type: 'getDpopJkt' });
            dpopJkt = response?.jkt ?? undefined;
        } catch {
            // LADR: No key: the token request goes out without a proof and gets a Bearer token
        }
    }

    await setPendingAuth({
        loginDomain,
        clientId: overrideClientId, // Store only if custom (null means use default)
        connectionId,
        state, // For CSRF validation
        codeVerifier: pkce?.codeVerifier ?? null,
        sessionType,
    });

    const authUrl = buildOAuthUrl(
        loginDomain,
        clientId,
        CALLBACK_URL,
        state,
        useCodeFlow,
        pkce?.codeChallenge,
        dpopJkt
    );
    chrome.tabs.create({ url: authUrl });
}

/**
 * LADR: True when the service worker can reach the token endpoint without the proxy: site access
 * is granted (asking for it if needed) and Chrome doesn't block it. An admin policy can block
 * granted access, and then the code exchange would fail only after the user signed in.
 */
async function canSignInDirectly(loginDomain: string): Promise<boolean> {
    if (!(await ensureSalesforceHostAccess(loginDomain))) return false;

    try {
        const response = await chrome.runtime.sendMessage({
            type: 'checkTokenEndpoint',
            loginDomain,
        });
        return response?.reachable === true;
    } catch {
        return false;
    }
}

/**
 * LADR: startAuthorization for sign-in buttons. When a DPoP or Bearer session can't sign in, offers
 * a Legacy sign-in on the spot (the callback then saves Legacy as the session type), so the
 * user doesn't have to change it in Settings. Other errors are shown as an alert.
 * @returns true when a sign-in tab was opened
 */
export async function startAuthorizationWithLegacyOffer(
    overrideLoginDomain: string | null,
    overrideClientId: string | null,
    connectionId: string | null,
    sessionType: SessionType = 'DPoP'
): Promise<boolean> {
    try {
        await startAuthorization(overrideLoginDomain, overrideClientId, connectionId, sessionType);
        return true;
    } catch (error) {
        if (!(error instanceof NoSignInRouteError)) {
            alert((error as Error).message);
            return false;
        }
    }
    if (!confirm(LEGACY_SIGN_IN_OFFER)) return false;
    try {
        await startAuthorization(overrideLoginDomain, overrideClientId, connectionId, 'Legacy');
        return true;
    } catch (error) {
        alert((error as Error).message);
        return false;
    }
}
