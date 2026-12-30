// Fetch routing and proxy connection utilities

import { getActiveConnectionId, triggerAuthExpired } from '../auth/auth';
import { debugInfo } from '../lib/debug';
import { buildMaybeSentMessage } from '../lib/maybe-sent';
import { getPlatform } from '../platform';

// Test extension ID used by headless test mode
const TEST_EXTENSION_ID = 'test-extension-id';

// --- Types ---

export interface FetchOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}

export interface FetchResponse {
    success: boolean;
    status: number;
    statusText?: string;
    data?: string;
    error?: string;
    authExpired?: boolean;
    connectionId?: string;
    headers?: Record<string, string>;
    /** The proxy got the request but gave no answer from Salesforce: never send it again */
    maybeSent?: boolean;
    /** The proxy never connected to Salesforce: safe to send directly. Opposite of maybeSent */
    notSent?: boolean;
}

// --- Proxy Connection State ---
let PROXY_CONNECTED = false;

export function setProxyConnected(connected: boolean): void {
    PROXY_CONNECTED = connected;
}

// How long requests may wait for a service worker that doesn't answer the status lookup
const PROXY_STATUS_WAIT_MS = 2000;

let proxyStatusTimer: ReturnType<typeof setTimeout> | undefined;
let resolveProxyStatus: () => void;
const proxyStatusSettled = new Promise<void>(resolve => {
    resolveProxyStatus = resolve;
});

/**
 * Record the answer of a proxy status lookup and release the requests waiting for it.
 * Sets the routing flag first, so released requests already take the right route.
 * A page without a ProxyProvider makes no lookup and must call this itself.
 */
export function settleProxyStatus(connected: boolean): void {
    setProxyConnected(connected);
    resolveProxyStatus();
}

/**
 * Wait until the first proxy status lookup has settled, or the time limit passes.
 * All requests share one limit, so an unanswered lookup delays the page only once.
 */
async function waitForProxyStatus(): Promise<void> {
    proxyStatusTimer ??= setTimeout(resolveProxyStatus, PROXY_STATUS_WAIT_MS);
    await proxyStatusSettled;
}

/**
 * Helper to handle auth expiration from background responses
 */
function handleAuthExpired(response: FetchResponse, connectionId: string | null): FetchResponse {
    if (response.authExpired) {
        triggerAuthExpired(response.connectionId || connectionId || undefined);
    }
    return response;
}

/**
 * Host fetch (Chrome background service worker, or the VS Code extension host).
 * Requests made by the host are not subject to page CORS rules.
 */
export async function extensionFetch(
    url: string,
    options: FetchOptions = {},
    connectionId: string | null = null
): Promise<FetchResponse> {
    const connId = connectionId || getActiveConnectionId();
    const response = await getPlatform().sendMessage<FetchResponse>({
        type: 'fetch',
        url,
        options,
        connectionId: connId,
    });
    return handleAuthExpired(response, connId);
}

/**
 * Fetch via native proxy (bypasses all CORS restrictions)
 */
export async function proxyFetch(
    url: string,
    options: FetchOptions = {},
    connectionId: string | null = null
): Promise<FetchResponse> {
    if (typeof chrome !== 'undefined' && chrome.runtime) {
        const connId = connectionId || getActiveConnectionId();
        debugInfo('[proxyFetch]', options.method || 'GET', url);

        const response = (await chrome.runtime.sendMessage({
            type: 'proxyFetch',
            url,
            method: options.method,
            headers: options.headers,
            body: options.body,
            connectionId: connId,
        })) as FetchResponse;

        return handleAuthExpired(response, connId);
    }
    throw new Error('Proxy fetch requires extension context');
}

/**
 * Detect if we're running in a real extension context (Chrome or VS Code).
 * Returns false in headless test mode where chrome.runtime.id is mocked.
 */
function isExtensionContext(): boolean {
    if (getPlatform().kind === 'vscode') return true;
    if (typeof chrome === 'undefined' || !chrome.runtime) {
        return false;
    }
    // The mock sets id to TEST_EXTENSION_ID
    return chrome.runtime.id !== TEST_EXTENSION_ID;
}

/**
 * Perform a direct fetch (used in headless test mode).
 * MockRouter intercepts these at the network level.
 */
async function directFetch(url: string, options: FetchOptions = {}): Promise<FetchResponse> {
    try {
        const response = await fetch(url, {
            method: options.method || 'GET',
            headers: options.headers,
            body: options.body,
        });
        const data = await response.text();
        const headers: Record<string, string> = {};
        response.headers.forEach((value, key) => {
            headers[key.toLowerCase()] = value;
        });
        return {
            success: response.ok,
            status: response.status,
            statusText: response.statusText,
            data,
            headers,
        };
    } catch (error) {
        return {
            success: false,
            status: 0,
            error: error instanceof Error ? error.message : 'Network error',
        };
    }
}

/**
 * Detect a request that never left for Salesforce, so it is safe to send it directly instead.
 */
function isProxyConnectionError(response: FetchResponse): boolean {
    if (response.maybeSent) return false;
    if (response.notSent) return true;

    // No HTTP status or status 0 with an error message indicates transport failure
    if (response.status === 0 && response.error) return true;

    return !!response.error?.includes('Proxy not connected');
}

/**
 * Smart fetch: uses proxy if available, falls back to extensionFetch.
 * If the request never left for Salesforce, disables the proxy and sends it via the extension.
 * A request the proxy may have got is never sent again, whatever its method.
 * Requests made while the page opens wait until the proxy status is known.
 * In VS Code there is no proxy: the extension host makes every request directly.
 */
export async function smartFetch(url: string, options: FetchOptions = {}): Promise<FetchResponse> {
    // In headless test mode, use direct fetch
    if (!isExtensionContext()) {
        return directFetch(url, options);
    }

    if (getPlatform().kind === 'vscode') {
        return extensionFetch(url, options);
    }

    // The caller already built the URL and token, so keep their connection: the user can
    // switch orgs while the request waits
    const connectionId = getActiveConnectionId();

    if (!PROXY_CONNECTED) {
        await waitForProxyStatus();
    }

    if (PROXY_CONNECTED) {
        try {
            const response = await proxyFetch(url, options, connectionId);
            if (isProxyConnectionError(response)) {
                debugInfo('[smartFetch] Proxy connection error, falling back to extension fetch');
                PROXY_CONNECTED = false;
                return extensionFetch(url, options, connectionId);
            }
            return response;
        } catch (error) {
            // The message may have reached the background before the channel failed
            debugInfo('[smartFetch] Proxy fetch threw:', error);
            return {
                success: false,
                status: 0,
                maybeSent: true,
                error: buildMaybeSentMessage('The extension stopped before answering'),
            };
        }
    }
    return extensionFetch(url, options, connectionId);
}
