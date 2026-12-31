// Service Worker for sftools Chrome Extension

import {
    parseLightningUrl,
    findConnectionByDomain as findConnectionByDomainUtil,
} from '../lib/background-utils';
import { MaybeSentError } from '../lib/maybe-sent';
import type { SalesforceConnection } from '../types/salesforce';
import {
    connectNative,
    disconnectNative,
    sendProxyRequest,
    isProxyConnected,
    getProxyInfo,
} from './native-messaging';
import {
    canReachTokenEndpoint,
    exchangeCodeForTokens,
    getAuthorizationDpopJkt,
    isReplacedAccessToken,
    isTokenEndpointReachable,
    refreshAccessToken,
} from './auth';
import { DPOP_SCHEME, getTokenScheme, handleDpopNonce, withDpopProof } from './dpop';
import { debugInfo } from './debug';

// ============================================================================
// Message Types
// ============================================================================

interface FetchRequest {
    type: 'fetch';
    url: string;
    options: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
    };
    connectionId?: string;
}

interface ConnectProxyRequest {
    type: 'connectProxy';
}

interface DisconnectProxyRequest {
    type: 'disconnectProxy';
}

interface CheckProxyConnectionRequest {
    type: 'checkProxyConnection';
}

interface GetDpopJktRequest {
    type: 'getDpopJkt';
}

interface CheckTokenEndpointRequest {
    type: 'checkTokenEndpoint';
    loginDomain: string;
}

interface GetProxyInfoRequest {
    type: 'getProxyInfo';
}

interface TokenExchangeRequest {
    type: 'tokenExchange';
    code: string;
    redirectUri: string;
    loginDomain: string;
    clientId: string;
    codeVerifier?: string;
    /** False for a Bearer session (no DPoP proof); absent means DPoP */
    useDpop?: boolean;
    /** Legacy session: only through the proxy, never directly with site access */
    proxyOnly?: boolean;
}

interface SubscribeRequest {
    type: 'subscribe';
    accessToken: string;
    instanceUrl: string;
    channel: string;
    replayPreset?: string;
    replayId?: string | number;
}

interface UnsubscribeRequest {
    type: 'unsubscribe';
    subscriptionId: string;
}

interface GetTopicRequest {
    type: 'getTopic';
    accessToken: string;
    instanceUrl: string;
    topicName: string;
    tenantId: string;
}

interface GetSchemaRequest {
    type: 'getSchema';
    accessToken: string;
    instanceUrl: string;
    schemaId: string;
    tenantId: string;
}

type BackgroundRequest =
    | FetchRequest
    | ConnectProxyRequest
    | DisconnectProxyRequest
    | CheckProxyConnectionRequest
    | GetDpopJktRequest
    | CheckTokenEndpointRequest
    | GetProxyInfoRequest
    | TokenExchangeRequest
    | SubscribeRequest
    | UnsubscribeRequest
    | GetTopicRequest
    | GetSchemaRequest;

interface FetchResponse {
    success: boolean;
    status: number;
    statusText?: string;
    headers?: Record<string, string>;
    data?: string;
    error?: string;
    authExpired?: boolean;
    connectionId?: string;
    maybeSent?: boolean;
    [key: string]: unknown;
}

interface ProxyResponse {
    success: boolean;
    version?: string;
    error?: string;
    connected?: boolean;
    httpPort?: number | null;
    hasSecret?: boolean;
    status?: number;
    statusText?: string;
    data?: string;
    authExpired?: boolean;
    accessToken?: string;
    refreshToken?: string;
    instanceUrl?: string;
    loginDomain?: string;
    subscriptionId?: string;
    [key: string]: unknown;
}

// ============================================================================
// Extension Action Handler
// ============================================================================

chrome.action.onClicked.addListener(async (tab: chrome.tabs.Tab) => {
    if (tab.id !== undefined) {
        await chrome.sidePanel.open({ tabId: tab.id });
    }
});

// ============================================================================
// Context Menu Setup
// ============================================================================

const SFTOOLS_MENU_ID = 'sftools-parent';
const RECORD_MENU_ID = 'view-edit-record';

chrome.runtime.onInstalled.addListener(() => {
    // Parent menu - appears on Salesforce pages
    chrome.contextMenus.create({
        id: SFTOOLS_MENU_ID,
        title: 'sftools',
        contexts: ['page'],
        documentUrlPatterns: ['*://*.my.salesforce.com/*', '*://*.lightning.force.com/*'],
    });

    // Child menu item
    chrome.contextMenus.create({
        id: RECORD_MENU_ID,
        parentId: SFTOOLS_MENU_ID,
        title: 'View/Edit Record',
        contexts: ['page'],
        documentUrlPatterns: ['*://*.my.salesforce.com/*', '*://*.lightning.force.com/*'],
    });
});

chrome.contextMenus.onClicked.addListener(
    async (info: chrome.contextMenus.OnClickData, tab?: chrome.tabs.Tab) => {
        if (info.menuItemId === RECORD_MENU_ID && tab) {
            await handleViewEditRecord(tab);
        }
    }
);

async function findConnectionByDomain(tabUrl: string): Promise<SalesforceConnection | null> {
    const { connections } = await chrome.storage.local.get(['connections']);
    return findConnectionByDomainUtil(connections as SalesforceConnection[], tabUrl);
}

async function handleViewEditRecord(tab: chrome.tabs.Tab): Promise<void> {
    const iconUrl = chrome.runtime.getURL('dist/icon.png');

    if (!tab.url) {
        return;
    }

    const parsed = parseLightningUrl(tab.url);
    if (!parsed) {
        chrome.notifications.create({
            type: 'basic',
            iconUrl,
            title: 'sftools',
            message: 'Navigate to a Salesforce record page to use this feature.',
        });
        return;
    }

    const connection = await findConnectionByDomain(tab.url);
    if (!connection) {
        chrome.notifications.create({
            type: 'basic',
            iconUrl,
            title: 'sftools',
            message: 'No saved connection for this Salesforce org. Please authorize first.',
        });
        return;
    }

    const viewerUrl =
        `${chrome.runtime.getURL(
            'dist/pages/record/record.html'
        )}?objectType=${encodeURIComponent(parsed.objectType)}` +
        `&recordId=${encodeURIComponent(parsed.recordId)}` +
        `&connectionId=${encodeURIComponent(connection.id)}`;

    chrome.tabs.create({ url: viewerUrl });
}

// ============================================================================
// Helper Functions
// ============================================================================

function proxyRequired<T extends BackgroundRequest>(
    handler: (request: T) => Promise<ProxyResponse>
) {
    return async (request: T): Promise<ProxyResponse> => {
        if (!isProxyConnected()) {
            return { success: false, error: 'Proxy not connected' };
        }
        try {
            return await handler(request);
        } catch (error) {
            return { success: false, error: (error as Error).message };
        }
    };
}

// Origins the proxy could not connect to, and when to try it for them again
const PROXY_UNREACHABLE_RETRY_MS = 30000;
const proxyRetryTimes = new Map<string, number>();

// Uploads, slow queries and Apex can take minutes, and a timed-out request is never sent again.
// Chrome stops the service worker when one request takes over 5 minutes, so end before that
// to still tell the user what happened.
const SALESFORCE_TIMEOUT_MS = 4 * 60 * 1000;

/**
 * Send a request through the proxy, or return null when it is safe to send it directly:
 * the proxy never got it, or never connected to Salesforce (`notSent`). Any other failure
 * may have reached Salesforce, so it is thrown or answered as it is and never sent again.
 */
async function sendThroughProxy(
    url: string,
    options: FetchRequest['options'],
    headers: Record<string, string>
): Promise<ProxyResponse | null> {
    const { origin } = new URL(url);
    if (!isProxyConnected() || Date.now() < (proxyRetryTimes.get(origin) ?? 0)) return null;

    try {
        const response = await sendProxyRequest(
            {
                type: 'rest',
                url,
                method: options.method,
                headers,
                body: options.body,
            },
            SALESFORCE_TIMEOUT_MS
        );
        if (!response.notSent) return response;

        proxyRetryTimes.set(origin, Date.now() + PROXY_UNREACHABLE_RETRY_MS);
        return null;
    } catch (error) {
        if (error instanceof MaybeSentError) throw error;
        return null;
    }
}

/**
 * Probe the org's unauthenticated REST versions endpoint.
 * Salesforce sends 401 responses without CORS headers, so in extension fetch an
 * expired session fails exactly like a missing CORS entry ("Failed to fetch").
 * If this unauthenticated request gets any response, the origin is allowed and
 * the earlier failure came from the session, not from CORS.
 */
async function isOriginAllowed(url: string): Promise<boolean> {
    try {
        await fetch(`${new URL(url).origin}/services/data/`, {
            method: 'GET',
            headers: { Accept: 'application/json' },
        });
        return true;
    } catch {
        return false;
    }
}

function responseMeta(response: Response | ProxyResponse): {
    status: number;
    headers: Record<string, string> | undefined;
} {
    if (response instanceof Response) {
        const headers: Record<string, string> = {};
        response.headers.forEach((value, key) => {
            headers[key.toLowerCase()] = value;
        });
        return { status: response.status, headers };
    }
    const proxyResponse = response as { status?: number; headers?: Record<string, string> };
    return { status: proxyResponse.status ?? 0, headers: proxyResponse.headers };
}

/**
 * Wrap a request function so requests with a DPoP-bound token (Authorization: DPoP)
 * carry a fresh proof, and are retried once when the server asks for a DPoP nonce.
 */
function withDpop(
    send: (headers: Record<string, string>) => Promise<Response | ProxyResponse>,
    method: string,
    url: string
): (headers: Record<string, string>) => Promise<Response | ProxyResponse> {
    return async headers => {
        const response = await send(await withDpopProof(headers, method, url));
        if (getTokenScheme(headers) !== DPOP_SCHEME) return response;
        const { status, headers: responseHeaders } = responseMeta(response);
        if (!handleDpopNonce(url, status, responseHeaders)) return response;
        debugInfo('Server asked for a DPoP nonce, retrying');
        return send(await withDpopProof(headers, method, url));
    };
}

/**
 * Generic fetch wrapper with 401 retry logic
 * @param probeUrl - a network failure on an authenticated request probes this URL's origin
 *   to tell an expired session apart from a CORS error. That is for the direct route only:
 *   a request the proxy may have sent (`maybeSent`) is never probed and retried.
 */
async function fetchWithRetry(
    fetchFn: (headers: Record<string, string>) => Promise<Response | ProxyResponse>,
    convertFn: (response: Response | ProxyResponse) => Promise<FetchResponse>,
    headers: Record<string, string> | undefined,
    connectionId: string | undefined,
    probeUrl: string
): Promise<FetchResponse> {
    const hasAuth = !!headers?.Authorization;
    const usedToken = headers?.Authorization?.split(' ')[1];
    const retryWithToken = async (
        newAccessToken: string,
        tokenType: string
    ): Promise<FetchResponse> => {
        const retryResponse = await fetchFn({
            ...headers,
            Authorization: `${tokenType} ${newAccessToken}`,
        });
        return convertFn(retryResponse);
    };

    try {
        const response = await fetchFn(headers || {});
        const converted = await convertFn(response);
        return await handle401WithRefresh(
            converted,
            connectionId,
            hasAuth,
            retryWithToken,
            usedToken
        );
    } catch (error) {
        // CORS errors manifest as network failures with status 0
        // Include status: 0 so CORS detection logic can identify these errors
        const networkError: FetchResponse = {
            success: false,
            status: 0,
            error: (error as Error).message,
            ...(error instanceof MaybeSentError && { maybeSent: true }),
        };
        // TODO: on the direct route, a network failure after Salesforce got the request also
        // ends up here, and a successful probe and refresh then send it a second time
        if (networkError.maybeSent || !hasAuth || !(await isOriginAllowed(probeUrl))) {
            return networkError;
        }
        debugInfo('Authenticated request failed but origin is allowed; treating as 401');
        try {
            return await handle401WithRefresh(
                { success: false, status: 401, statusText: 'Unauthorized' },
                connectionId,
                hasAuth,
                retryWithToken,
                usedToken
            );
        } catch {
            return networkError;
        }
    }
}

/**
 * Handle 401 response with automatic token refresh
 * Generic wrapper that attempts refresh and retries the request
 */
async function handle401WithRefresh(
    response: FetchResponse,
    connectionId: string | undefined,
    hasAuth: boolean,
    retryFn: (newAccessToken: string, tokenType: string) => Promise<FetchResponse>,
    usedToken?: string
): Promise<FetchResponse> {
    if (response.status !== 401 || !connectionId || !hasAuth) {
        return response;
    }

    const { connections } = await chrome.storage.local.get(['connections']);
    const connection = (connections as SalesforceConnection[] | undefined)?.find(
        c => c.id === connectionId
    );

    // Another request already refreshed this connection: retry with the stored token.
    // Refreshing again would reuse a rotated refresh token.
    if (
        connection &&
        usedToken &&
        connection.accessToken !== usedToken &&
        isReplacedAccessToken(connectionId, usedToken)
    ) {
        debugInfo('Got 401 with an old token, retrying with the stored token');
        return retryFn(connection.accessToken, connection.tokenType ?? 'Bearer');
    }

    const canRefresh =
        !!connection?.refreshToken &&
        (await canReachTokenEndpoint(
            connection.loginDomain || 'https://login.salesforce.com',
            connection.sessionType === 'Legacy'
        ));

    if (connection && canRefresh) {
        debugInfo('Got 401, attempting token refresh for connection:', connectionId);
        const refreshResult = await refreshAccessToken(connection);

        if (refreshResult.success) {
            debugInfo('Token refresh succeeded, retrying request');
            return retryFn(refreshResult.accessToken, refreshResult.tokenType);
        }
        debugInfo('Token refresh failed:', refreshResult.error);
        return {
            success: false,
            status: 401,
            statusText: 'Unauthorized',
            authExpired: true,
            connectionId: connectionId,
            error: refreshResult.error,
        };
    }
    debugInfo(
        'Cannot refresh - refreshToken:',
        !!connection?.refreshToken,
        'token endpoint reachable:',
        canRefresh
    );
    return {
        success: false,
        status: 401,
        statusText: 'Unauthorized',
        authExpired: true,
        connectionId: connectionId,
        error: 'Session expired',
    };
}

// ============================================================================
// Message Handlers
// ============================================================================

// The one place a request's route is chosen: the proxy when it is connected, else directly
const handlers: Record<string, (request: BackgroundRequest) => Promise<ProxyResponse>> = {
    fetch: async (request: BackgroundRequest) => {
        const req = request as FetchRequest;
        await startupRoutable;
        return fetchWithRetry(
            withDpop(
                async headers =>
                    (await sendThroughProxy(req.url, req.options, headers)) ??
                    fetch(req.url, {
                        ...req.options,
                        headers,
                    }),
                req.options.method || 'GET',
                req.url
            ),
            async (response: Response | ProxyResponse) => {
                if (response instanceof Response) {
                    const headers: Record<string, string> = {};
                    response.headers.forEach((value, key) => {
                        headers[key.toLowerCase()] = value;
                    });
                    return {
                        success: response.ok,
                        status: response.status,
                        statusText: response.statusText,
                        headers,
                        data: await response.text(),
                    };
                }
                return response as unknown as FetchResponse;
            },
            req.options.headers,
            req.connectionId,
            req.url
        );
    },

    connectProxy: () => connectNative(),

    disconnectProxy: () => {
        disconnectNative();
        return Promise.resolve({ success: true });
    },

    checkProxyConnection: () => {
        const info = getProxyInfo();
        return Promise.resolve({ success: true, ...info });
    },

    // Thumbprint of the DPoP key, sent as dpop_jkt on /authorize (the key lives here)
    getDpopJkt: async () => ({ success: true, jkt: await getAuthorizationDpopJkt() }),

    // Sign-in asks before using the direct route: granted site access can still be blocked
    checkTokenEndpoint: async (request: BackgroundRequest) => ({
        success: true,
        reachable: await isTokenEndpointReachable(
            (request as CheckTokenEndpointRequest).loginDomain
        ),
    }),

    // Opening a page often starts this service worker, so wait for the auto-connect
    // rather than show a proxy that is about to connect as disconnected
    getProxyInfo: async () => {
        await startupConnect;
        return { success: true, ...getProxyInfo() };
    },

    tokenExchange: (request: BackgroundRequest) => {
        const req = request as TokenExchangeRequest;
        return exchangeCodeForTokens(
            req.code,
            req.redirectUri,
            req.loginDomain,
            req.clientId,
            req.codeVerifier,
            req.useDpop !== false,
            req.proxyOnly === true
        );
    },

    subscribe: proxyRequired(async (request: BackgroundRequest) => {
        const req = request as SubscribeRequest;
        const subscriptionId = crypto.randomUUID();
        const response = await sendProxyRequest({
            type: 'subscribe',
            subscriptionId,
            accessToken: req.accessToken,
            instanceUrl: req.instanceUrl,
            channel: req.channel,
            replayPreset: req.replayPreset,
            replayId: req.replayId,
        });
        return { ...response, subscriptionId };
    }),

    unsubscribe: proxyRequired((request: BackgroundRequest) => {
        const req = request as UnsubscribeRequest;
        return sendProxyRequest({ type: 'unsubscribe', subscriptionId: req.subscriptionId });
    }),

    getTopic: proxyRequired((request: BackgroundRequest) => {
        const req = request as GetTopicRequest;
        return sendProxyRequest({
            type: 'getTopic',
            accessToken: req.accessToken,
            instanceUrl: req.instanceUrl,
            topicName: req.topicName,
            tenantId: req.tenantId,
        });
    }),

    getSchema: proxyRequired((request: BackgroundRequest) => {
        const req = request as GetSchemaRequest;
        return sendProxyRequest({
            type: 'getSchema',
            accessToken: req.accessToken,
            instanceUrl: req.instanceUrl,
            schemaId: req.schemaId,
            tenantId: req.tenantId,
        });
    }),
};

chrome.runtime.onMessage.addListener(
    (
        request: BackgroundRequest,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: ProxyResponse) => void
    ) => {
        const handler = handlers[request.type];
        if (!handler) return false;

        Promise.resolve(handler(request))
            .then(sendResponse)
            .catch(error => sendResponse({ success: false, error: (error as Error).message }));
        return true;
    }
);

// ============================================================================
// Auto-connect to Proxy on Startup (if enabled)
// ============================================================================

async function connectOnStartup(): Promise<void> {
    const { proxyEnabled } = await chrome.storage.local.get(['proxyEnabled']);
    if (!proxyEnabled) return;

    const result = await connectNative();
    if (result.success) debugInfo('Auto-connected to proxy');
}

// Settles once the auto-connect is done, whether or not it worked
const startupConnect = connectOnStartup().catch(() => {
    /* ignore */
});

// How long requests may wait for the auto-connect: a hung proxy must not block them
const PROXY_STARTUP_WAIT_MS = 2000;

// All requests share one limit, counted from when the service worker starts
const startupRoutable = Promise.race([
    startupConnect,
    new Promise<void>(resolve => setTimeout(resolve, PROXY_STARTUP_WAIT_MS)),
]);
