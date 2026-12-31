// Proxy Route Module for sftools Chrome Extension
// The one place that decides whether a request the proxy failed to send may go directly

import { MaybeSentError } from '../lib/maybe-sent';
import { isProxyConnected, sendProxyRequest, type ProxyResponse } from './native-messaging';

interface RestRequest {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
}

// Origins the proxy could not connect to, and when to try it for them again
const PROXY_UNREACHABLE_RETRY_MS = 30000;
const proxyRetryTimes = new Map<string, number>();

/**
 * Send a request through the proxy, or return null when it is safe to send it directly:
 * the proxy never got it, or never connected to Salesforce (`notSent`). Any other failure
 * may have reached Salesforce, so it is thrown or answered as it is and never sent again.
 * @param timeoutMs - how long to wait for the answer (30 s when omitted)
 */
export async function sendThroughProxy(
    request: RestRequest,
    timeoutMs?: number
): Promise<ProxyResponse | null> {
    const { origin } = new URL(request.url);
    if (!isProxyConnected() || Date.now() < (proxyRetryTimes.get(origin) ?? 0)) return null;

    try {
        const response = await sendProxyRequest({ type: 'rest', ...request }, timeoutMs);
        if (!response.notSent) return response;

        proxyRetryTimes.set(origin, Date.now() + PROXY_UNREACHABLE_RETRY_MS);
        return null;
    } catch (error) {
        if (error instanceof MaybeSentError) throw error;
        return null;
    }
}
