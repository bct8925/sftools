// Native Messaging Module for sftools Chrome Extension
// Handles communication with the local proxy via Chrome Native Messaging

import { buildMaybeSentMessage, MaybeSentError } from '../lib/maybe-sent';
import type { ProxyStatusMessage } from '../types/proxy';
import { debugInfo } from './debug';

const NATIVE_HOST_NAME = 'com.sftools.proxy';
const MAX_NATIVE_MESSAGE_SIZE = 800 * 1024; // 800KB — matches proxy's payload-store threshold
const REQUEST_TIMEOUT_MS = 30000;

let nativePort: chrome.runtime.Port | null = null;
const pendingRequests = new Map<
    number,
    {
        resolve: (response: NativeMessageResponse) => void;
        reject: (error: Error) => void;
    }
>();
let requestId = 0;

// HTTP server info for large payloads (received during init)
let proxyHttpPort: number | null = null;
let proxySecret: string | null = null;
let proxyVersion: string | null = null;

interface StreamEvent {
    type: 'streamEvent' | 'streamError' | 'streamEnd';
    [key: string]: unknown;
}

interface NativeMessageResponse {
    type?: string;
    id?: number;
    success: boolean;
    version?: string;
    httpPort?: number;
    secret?: string;
    error?: string;
    largePayload?: string;
    data?: string;
    [key: string]: unknown;
}

interface InitResponse {
    success: boolean;
    version?: string;
    httpPort?: number;
    secret?: string;
    error?: string;
    [key: string]: unknown;
}

interface ProxyRequest {
    type: string;
    url?: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    largeBody?: string;
    subscriptionId?: string;
    accessToken?: string;
    instanceUrl?: string;
    channel?: string;
    replayPreset?: string;
    replayId?: string | number;
    topicName?: string;
    schemaId?: string;
    tenantId?: string;
}

export interface ProxyResponse {
    success: boolean;
    data?: string;
    error?: string;
    status?: number;
    maybeSent?: boolean;
    notSent?: boolean;
    largePayload?: string;
    [key: string]: unknown;
}

/**
 * Connect to native host and perform init handshake
 */
export function connectNative(): Promise<InitResponse> {
    if (nativePort) {
        return Promise.resolve({ success: true, version: 'connected' });
    }

    return new Promise(resolve => {
        try {
            nativePort = chrome.runtime.connectNative(NATIVE_HOST_NAME);

            nativePort.onMessage.addListener((message: unknown) => {
                const msg = message as StreamEvent | NativeMessageResponse;

                // Check if this is a streaming event (no request ID)
                if (
                    msg.type === 'streamEvent' ||
                    msg.type === 'streamError' ||
                    msg.type === 'streamEnd'
                ) {
                    chrome.runtime.sendMessage(msg).catch(() => {
                        /* ignore */
                    });
                    return;
                }

                const response = msg as NativeMessageResponse;
                // Handle request-response messages
                if (response.id !== undefined) {
                    const pending = pendingRequests.get(response.id);
                    if (pending) {
                        pending.resolve(response);
                        pendingRequests.delete(response.id);
                    }
                }
            });

            nativePort.onDisconnect.addListener(() => {
                const error = chrome.runtime.lastError?.message || 'Disconnected';
                debugInfo('Native host disconnected:', error);

                nativePort = null;
                proxyHttpPort = null;
                proxySecret = null;
                proxyVersion = null;

                rejectPendingRequests();
                publishProxyStatus();
            });

            // Perform init handshake to get HTTP server info
            sendNativeMessage({ type: 'init' })
                .then(initResponse => {
                    if (initResponse.success) {
                        proxyHttpPort = initResponse.httpPort || null;
                        proxySecret = initResponse.secret || null;
                        proxyVersion = initResponse.version || null;
                        debugInfo(`Proxy connected: HTTP server on port ${proxyHttpPort}`);

                        publishProxyStatus();
                        resolve(initResponse);
                    } else {
                        throw new Error(initResponse.error || 'Init failed');
                    }
                })
                .catch(err => {
                    console.error('Native init failed:', err);
                    disconnectNative();
                    // The handshake never reaches Salesforce, so there is nothing to check there
                    const error =
                        err instanceof MaybeSentError
                            ? 'Could not connect to the local proxy. Check that it is installed.'
                            : (err as Error).message;
                    resolve({ success: false, error });
                });
        } catch (err) {
            console.error('Failed to connect to native host:', err);
            publishProxyStatus();
            resolve({ success: false, error: (err as Error).message });
        }
    });
}

/**
 * Disconnect from native host
 */
export function disconnectNative(): void {
    if (nativePort) {
        nativePort.disconnect();
        nativePort = null;
    }
    proxyHttpPort = null;
    proxySecret = null;
    proxyVersion = null;
    // Chrome doesn't fire onDisconnect on the side that disconnects
    rejectPendingRequests();
    publishProxyStatus();
}

/** No answer can arrive once the port is closed, so don't leave requests waiting for one */
function rejectPendingRequests(): void {
    for (const pending of pendingRequests.values()) {
        pending.reject(new MaybeSentError('The proxy disconnected before answering'));
    }
    pendingRequests.clear();
}

/** Tell every open page the proxy status, so none has to remember an old answer */
function publishProxyStatus(): void {
    const message: ProxyStatusMessage = {
        type: 'proxyStatus',
        connected: isProxyConnected(),
        httpPort: proxyHttpPort,
        version: proxyVersion,
    };
    chrome.runtime.sendMessage(message).catch(() => {
        /* no page is open */
    });
}

/**
 * Send message to native host (low-level).
 * Once the message is posted, every failure is a MaybeSentError.
 */
function sendNativeMessage(
    message: ProxyRequest,
    timeoutMs: number = REQUEST_TIMEOUT_MS
): Promise<NativeMessageResponse> {
    return new Promise((resolve, reject) => {
        if (!nativePort) {
            reject(new Error('Native host not connected'));
            return;
        }

        const id = ++requestId;
        const timeoutId = setTimeout(() => {
            pendingRequests.delete(id);
            reject(new MaybeSentError(`The request timed out after ${timeoutMs / 1000} seconds`));
        }, timeoutMs);

        pendingRequests.set(id, {
            resolve: (response: NativeMessageResponse) => {
                clearTimeout(timeoutId);
                resolve(response);
            },
            reject: (error: Error) => {
                clearTimeout(timeoutId);
                reject(error);
            },
        });

        nativePort.postMessage({ id, ...message });
    });
}

/**
 * Fetch large payload from HTTP server using secret
 */
async function fetchLargePayload(payloadId: string): Promise<string> {
    if (!proxyHttpPort || !proxySecret) {
        throw new Error('Proxy HTTP server not available');
    }

    const response = await fetch(`http://127.0.0.1:${proxyHttpPort}/payload/${payloadId}`, {
        headers: { 'X-Proxy-Secret': proxySecret },
    });

    if (!response.ok) {
        throw new Error(`Failed to fetch payload: ${response.status}`);
    }

    return response.text();
}

/**
 * Upload a large body to the proxy HTTP server, returning a payload ID
 */
async function uploadLargeBody(body: string): Promise<string> {
    if (!proxyHttpPort || !proxySecret) {
        throw new Error('Proxy HTTP server not available');
    }

    const response = await fetch(`http://127.0.0.1:${proxyHttpPort}/payload`, {
        method: 'POST',
        headers: { 'X-Proxy-Secret': proxySecret },
        body,
    });

    if (!response.ok) {
        throw new Error(`Failed to upload large body: ${response.status}`);
    }

    const result = (await response.json()) as { id: string };
    return result.id;
}

/**
 * Upload a large request body over HTTP to avoid the native messaging size limit
 */
async function buildUploadedMessage(message: ProxyRequest, body: string): Promise<ProxyRequest> {
    const { body: _body, ...rest } = message;
    return { ...rest, largeBody: await uploadLargeBody(body) };
}

/**
 * Read the answer to a request the proxy already has, downloading it when it is large
 */
async function processResponse(response: NativeMessageResponse): Promise<ProxyResponse> {
    if (!response.largePayload) return response;
    try {
        return JSON.parse(await fetchLargePayload(response.largePayload)) as ProxyResponse;
    } catch (error) {
        throw new MaybeSentError(
            `The response from the proxy could not be read (${(error as Error).message})`
        );
    }
}

/**
 * Send proxy request with automatic large payload handling
 * @param timeoutMs - how long to wait for the answer (30 s when omitted)
 */
export async function sendProxyRequest(
    message: ProxyRequest,
    timeoutMs?: number
): Promise<ProxyResponse> {
    const { body } = message;
    // Checked here so that a small request is posted at once, without waiting a tick
    const outgoing =
        body && new Blob([body]).size >= MAX_NATIVE_MESSAGE_SIZE
            ? await buildUploadedMessage(message, body)
            : message;
    const response = await processResponse(await sendNativeMessage(outgoing, timeoutMs));

    // A REST answer with no HTTP status means the proxy's call failed, maybe after sending it,
    // unless the proxy says notSent. Proxies installed before notSent never say it.
    const isAnswered = response.success || response.status !== undefined;
    if (message.type !== 'rest' || isAnswered || response.notSent) {
        return response;
    }
    return {
        ...response,
        status: 0,
        maybeSent: true,
        error: buildMaybeSentMessage(response.error || 'The proxy got no response'),
    };
}

/**
 * Check if proxy is connected
 */
export function isProxyConnected(): boolean {
    return nativePort !== null && proxyHttpPort !== null;
}

/**
 * Get proxy connection info
 */
export function getProxyInfo(): {
    connected: boolean;
    httpPort: number | null;
    version: string | undefined;
    hasSecret: boolean;
} {
    return {
        connected: isProxyConnected(),
        httpPort: proxyHttpPort,
        version: proxyVersion ?? undefined,
        hasSecret: !!proxySecret,
    };
}
