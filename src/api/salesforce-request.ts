// Salesforce REST API request wrapper

import { triggerAuthExpired } from '../auth/auth';
import { ConnectionRun } from './connection-run';
import type { FetchResponse } from './fetch';
import { isCorsError, showCorsErrorModal } from './cors-detection';

// --- Types ---

interface SalesforceRequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    params?: Record<string, string>;
    responseType?: 'json' | 'text';
    /** The run this request is a step of. A request on its own is a run of one. */
    run?: ConnectionRun;
    /** Return a successful answer even if the run stopped meanwhile, to learn what to undo */
    keepLateAnswer?: boolean;
    /** Return a 404 with a null body instead of throwing, when "not found" is a normal answer */
    allowNotFound?: boolean;
}

export interface SalesforceResponse<T = unknown> extends FetchResponse {
    json: T | null;
    text: string | null;
}

interface SalesforceErrorResponse {
    message?: string;
}

/**
 * Make an authenticated Salesforce REST API request
 * Handles URL building, headers, and error parsing
 * Uses proxy if available, falls back to extension fetch
 */
export async function salesforceRequest<T = unknown>(
    endpoint: string,
    options: SalesforceRequestOptions = {}
): Promise<SalesforceResponse<T>> {
    const run = options.run ?? new ConnectionRun();
    const response = await run.send(endpoint, {
        method: options.method || 'GET',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...options.headers,
        },
        body: options.body,
    });

    const isAllowedNotFound = response.status === 404 && options.allowNotFound;
    if (!response.success && !isAllowedNotFound) {
        // Check for CORS errors first
        if (isCorsError(response)) {
            showCorsErrorModal();
            throw new Error(
                'CORS error - please configure CORS settings or enable the local proxy'
            );
        }

        // Check for 401 Unauthorized (session expired)
        if (response.status === 401 && !response.authExpired) {
            // Trigger auth expiration flow (proxy requests don't set authExpired flag)
            triggerAuthExpired(run.connectionId || undefined, 'Session expired');
        }
        run.assertActive();

        // Use response.error if available (e.g., from auth expiration), otherwise parse response data
        if (response.error) {
            throw new Error(response.error);
        }
        let error: SalesforceErrorResponse | SalesforceErrorResponse[] = {
            message: response.statusText,
        };
        if (response.data) {
            try {
                error = JSON.parse(response.data) as
                    | SalesforceErrorResponse
                    | SalesforceErrorResponse[];
            } catch {
                // Response data isn't valid JSON (e.g., HTML maintenance page)
                error = { message: response.data.substring(0, 200) };
            }
        }
        const errorMessage = Array.isArray(error) ? error[0]?.message : error.message;
        throw new Error(errorMessage || 'Request failed');
    }

    if (!options.keepLateAnswer) {
        run.assertActive();
    }

    // The body is Salesforce's error list, not the data the caller asked for
    if (isAllowedNotFound) {
        return { ...response, json: null, text: null };
    }
    if (options.responseType === 'text') {
        return { ...response, json: null, text: response.data ?? null };
    }
    return {
        ...response,
        json: response.data ? (JSON.parse(response.data) as T) : null,
        text: null,
    };
}
