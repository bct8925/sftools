// Requests from a page to Salesforce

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
 * Make a request to Salesforce. The host picks the route: the Chrome service worker uses the
 * proxy when it is connected and fetches directly otherwise; the VS Code extension host
 * always fetches directly. Host requests are not subject to page CORS rules.
 */
export async function smartFetch(
    url: string,
    options: FetchOptions = {},
    // The caller already built the URL and token, so keep their connection: the user can
    // switch orgs while the request waits
    connectionId: string | null = getActiveConnectionId()
): Promise<FetchResponse> {
    // In headless test mode, use direct fetch
    if (!isExtensionContext()) {
        return directFetch(url, options);
    }

    try {
        const response = await getPlatform().sendMessage<FetchResponse>({
            type: 'fetch',
            url,
            options,
            connectionId,
        });
        return handleAuthExpired(response, connectionId);
    } catch (error) {
        // In VS Code a rejection is the host's own error. In Chrome the request may have
        // reached the service worker, and left it, before the channel failed
        if (getPlatform().kind === 'vscode') throw error;

        debugInfo('[smartFetch] No answer from the service worker:', error);
        return {
            success: false,
            status: 0,
            maybeSent: true,
            error: buildMaybeSentMessage('The extension stopped before answering'),
        };
    }
}
