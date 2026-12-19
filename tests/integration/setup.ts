/**
 * Integration Test Setup
 *
 * Provides Salesforce API client for integration tests that make real API calls.
 * Uses credentials from .env.test (see global-setup.ts, which checks and refreshes them first).
 *
 * - Every request goes through `salesforce.fetch()`, which adds the bearer token and, on a 401,
 *   gets a fresh token through `sf` (SF_TEST_ORG) and retries once. Without SF_TEST_ORG it fails
 *   with a message that says what to run.
 * - `uniqueName()` embeds a per-file RUN_TAG; afterAll deletes any Account/Contact carrying it, so
 *   records leaked by a failing test (or created by anonymous Apex) are still cleaned up.
 */

import { afterAll } from 'vitest';
import { config } from 'dotenv';
import { getOrgAuth } from '../../scripts/lib/sf-org-auth.js';
import { API_VERSION, tokenHelp } from './token-help.js';

// Load environment variables from .env.test (values set by global-setup win)
config({ path: '.env.test', quiet: true });

const orgAlias = process.env.SF_TEST_ORG;
let accessToken = process.env.SF_ACCESS_TOKEN;
const instanceUrl = process.env.SF_INSTANCE_URL?.replace(/\/$/, '');

if (!accessToken || !instanceUrl) {
    throw new Error(
        `Missing required environment variables: SF_ACCESS_TOKEN and SF_INSTANCE_URL\n${tokenHelp(orgAlias)}`
    );
}

/** Marks every name from uniqueName() in this test file, for the afterAll sweep. */
export const RUN_TAG = `sft${Date.now().toString(36)}${Math.random().toString(36).substring(2, 6)}`;

let refreshed = false;

/** Get a fresh access token through the Salesforce CLI (once per file). */
function refreshAccessToken(): boolean {
    if (!orgAlias || refreshed) return false;
    refreshed = true;
    const auth = getOrgAuth(orgAlias);
    if (auth.instanceUrl !== instanceUrl) {
        throw new Error(
            `SF_TEST_ORG (${orgAlias}) points at ${auth.instanceUrl}, not SF_INSTANCE_URL (${instanceUrl}).\n${tokenHelp(orgAlias)}`
        );
    }
    accessToken = auth.accessToken;
    salesforce.accessToken = auth.accessToken;
    return true;
}

/** fetch() with the current bearer token; refreshes the token once on 401. */
async function authFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const send = (): Promise<Response> =>
        fetch(url, {
            ...init,
            headers: {
                ...(init.headers as Record<string, string>),
                Authorization: `Bearer ${accessToken}`,
            },
        });
    let response = await send();
    if (response.status === 401) {
        if (refreshAccessToken()) {
            response = await send();
        }
        if (response.status === 401) {
            throw new Error(`Salesforce rejected the access token (401).\n${tokenHelp(orgAlias)}`);
        }
    }
    return response;
}

interface RestResponse {
    status: number;
    statusText: string;
    ok: boolean;
    headers: Record<string, string>;
    body: unknown;
}

interface CreatedRecord {
    objectType: string;
    recordId: string;
}

/**
 * Salesforce API client for integration tests
 */
export const salesforce = {
    accessToken,
    instanceUrl,

    /** fetch() against the org with the current token (refreshed on 401). */
    fetch: authFetch,

    /**
     * Make a REST API request
     */
    async request<T = unknown>(
        method: string,
        path: string,
        body: unknown = null
    ): Promise<T | null> {
        const url = `${instanceUrl}/services/data/v${API_VERSION}${path}`;

        const options: RequestInit = {
            method,
            headers: {
                'Content-Type': 'application/json',
            },
        };

        if (body) {
            options.body = JSON.stringify(body);
        }

        const response = await authFetch(url, options);

        if (!response.ok) {
            let errorMessage: string;
            try {
                const errors = await response.json();
                errorMessage = Array.isArray(errors)
                    ? errors.map((e: { message: string }) => e.message).join(', ')
                    : errors.message || JSON.stringify(errors);
            } catch {
                errorMessage = `HTTP ${response.status}: ${response.statusText}`;
            }
            throw new Error(`Salesforce API error: ${errorMessage}`);
        }

        if (response.status === 204) {
            return null;
        }

        return response.json();
    },

    /**
     * Make a Tooling API request
     */
    async toolingRequest<T = unknown>(
        method: string,
        path: string,
        body: unknown = null
    ): Promise<T | null> {
        const url = `${instanceUrl}/services/data/v${API_VERSION}/tooling${path}`;

        const options: RequestInit = {
            method,
            headers: {
                'Content-Type': 'application/json',
            },
        };

        if (body) {
            options.body = JSON.stringify(body);
        }

        const response = await authFetch(url, options);

        if (!response.ok) {
            let errorMessage: string;
            try {
                const errors = await response.json();
                errorMessage = Array.isArray(errors)
                    ? errors.map((e: { message: string }) => e.message).join(', ')
                    : errors.message || JSON.stringify(errors);
            } catch {
                errorMessage = `HTTP ${response.status}: ${response.statusText}`;
            }
            throw new Error(`Salesforce Tooling API error: ${errorMessage}`);
        }

        if (response.status === 204) {
            return null;
        }

        return response.json();
    },

    /**
     * Execute a SOQL query
     */
    async query<T = unknown>(soql: string): Promise<T[]> {
        const response = await this.request<{ records?: T[] }>(
            'GET',
            `/query?q=${encodeURIComponent(soql)}`
        );
        return response?.records || [];
    },

    /**
     * Execute a SOQL queryAll (includes deleted/archived records)
     */
    async queryAll<T = unknown>(soql: string): Promise<T[]> {
        const response = await this.request<{ records?: T[] }>(
            'GET',
            `/queryAll?q=${encodeURIComponent(soql)}`
        );
        return response?.records || [];
    },

    /**
     * Execute a Tooling API query
     */
    async toolingQuery<T = unknown>(soql: string): Promise<T[]> {
        const response = await this.toolingRequest<{ records?: T[] }>(
            'GET',
            `/query?q=${encodeURIComponent(soql)}`
        );
        return response?.records || [];
    },

    /**
     * Create a record
     */
    async createRecord(objectType: string, fields: Record<string, unknown>): Promise<string> {
        const response = await this.request<{ id: string }>(
            'POST',
            `/sobjects/${objectType}`,
            fields
        );
        return response!.id;
    },

    /**
     * Get a record by ID
     */
    async getRecord<T = unknown>(
        objectType: string,
        recordId: string,
        fields: string[] | null = null
    ): Promise<T> {
        let path = `/sobjects/${objectType}/${recordId}`;
        if (fields && fields.length > 0) {
            path += `?fields=${fields.join(',')}`;
        }
        return this.request<T>('GET', path) as Promise<T>;
    },

    /**
     * Update a record
     */
    async updateRecord(
        objectType: string,
        recordId: string,
        fields: Record<string, unknown>
    ): Promise<void> {
        await this.request('PATCH', `/sobjects/${objectType}/${recordId}`, fields);
    },

    /**
     * Delete a record
     */
    async deleteRecord(objectType: string, recordId: string): Promise<void> {
        await this.request('DELETE', `/sobjects/${objectType}/${recordId}`);
    },

    /**
     * Get object describe
     */
    async describeObject<T = unknown>(objectType: string): Promise<T> {
        return this.request<T>('GET', `/sobjects/${objectType}/describe`) as Promise<T>;
    },

    /**
     * Get global describe
     */
    async describeGlobal<T = unknown>(): Promise<T> {
        return this.request<T>('GET', '/sobjects') as Promise<T>;
    },

    /**
     * Execute anonymous Apex
     */
    async executeAnonymousApex<T = unknown>(code: string): Promise<T> {
        const response = await this.toolingRequest<T>(
            'GET',
            `/executeAnonymous/?anonymousBody=${encodeURIComponent(code)}`
        );
        return response as T;
    },

    /**
     * Get current user info
     */
    async getCurrentUser<T = unknown>(): Promise<T> {
        return this.request<T>('GET', '/chatter/users/me') as Promise<T>;
    },

    /**
     * Make a generic REST request (for REST API tab tests)
     */
    async restRequest(
        path: string,
        method = 'GET',
        body: string | Record<string, unknown> | null = null
    ): Promise<RestResponse> {
        const url = `${instanceUrl}${path}`;

        const options: RequestInit = {
            method,
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
            },
        };

        if (body) {
            options.body = typeof body === 'string' ? body : JSON.stringify(body);
        }

        const response = await authFetch(url, options);

        return {
            status: response.status,
            statusText: response.statusText,
            ok: response.ok,
            headers: Object.fromEntries(response.headers.entries()),
            body: await response.text().then(text => {
                try {
                    return JSON.parse(text);
                } catch {
                    return text;
                }
            }),
        };
    },
};

/**
 * Test data cleanup tracker
 */
export class TestDataManager {
    private createdRecords: CreatedRecord[] = [];

    /**
     * Track a created record for cleanup
     */
    track(objectType: string, recordId: string | undefined | null): void {
        if (!recordId) return;
        this.createdRecords.push({ objectType, recordId });
    }

    /**
     * Create a record and track it
     */
    async create(objectType: string, fields: Record<string, unknown>): Promise<string> {
        const id = await salesforce.createRecord(objectType, fields);
        this.track(objectType, id);
        return id;
    }

    /**
     * Clean up all tracked records (call in afterEach/afterAll)
     */
    async cleanup(): Promise<void> {
        // Delete in reverse order (children before parents)
        for (const { objectType, recordId } of this.createdRecords.reverse()) {
            try {
                await salesforce.deleteRecord(objectType, recordId);
            } catch (e) {
                // Already deleted (e.g. by the test itself) is fine
                if (/ENTITY_IS_DELETED|NOT_FOUND|entity is deleted/i.test((e as Error).message)) {
                    continue;
                }
                console.warn(
                    `Warning: Failed to delete ${objectType}/${recordId}: ${(e as Error).message}`
                );
            }
        }
        this.createdRecords = [];
    }
}

/**
 * Helper to generate unique test names
 */
let nameCounter = 0;
export function uniqueName(prefix = 'IntTest'): string {
    nameCounter += 1;
    return `${prefix}_${RUN_TAG}_${nameCounter}${Math.random().toString(36).substring(2, 6)}`;
}

/**
 * Safety net: delete every Account/Contact whose name carries this file's RUN_TAG. Catches records
 * a failing test never tracked (e.g. inserted by anonymous Apex before an assertion failed).
 */
async function sweepTaggedRecords(): Promise<void> {
    const sweeps: [string, string][] = [
        [
            'Contact',
            `SELECT Id FROM Contact WHERE LastName LIKE '%${RUN_TAG}%' OR FirstName LIKE '%${RUN_TAG}%'`,
        ],
        ['Account', `SELECT Id FROM Account WHERE Name LIKE '%${RUN_TAG}%'`],
    ];
    for (const [objectType, soql] of sweeps) {
        try {
            const records = await salesforce.query<{ Id: string }>(soql);
            for (let i = 0; i < records.length; i += 200) {
                const ids = records.slice(i, i + 200).map(r => r.Id);
                await salesforce.request(
                    'DELETE',
                    `/composite/sobjects?allOrNone=false&ids=${ids.join(',')}`
                );
            }
            if (records.length > 0) {
                console.warn(
                    `[integration] Swept ${records.length} leftover ${objectType} record(s)`
                );
            }
        } catch (e) {
            console.warn(`Warning: ${objectType} sweep failed: ${(e as Error).message}`);
        }
    }
}

afterAll(sweepTaggedRecords, 60000);

interface WaitForOptions {
    timeout?: number;
    interval?: number;
    message?: string;
}

/**
 * Helper to wait for a condition (with timeout)
 */
export async function waitFor(
    conditionFn: () => Promise<boolean> | boolean,
    options: WaitForOptions = {}
): Promise<boolean> {
    const { timeout = 30000, interval = 1000, message = 'Condition not met' } = options;
    const startTime = Date.now();

    while (Date.now() - startTime < timeout) {
        if (await conditionFn()) {
            return true;
        }
        await new Promise(resolve => setTimeout(resolve, interval));
    }

    throw new Error(`${message} (timeout: ${timeout}ms)`);
}
