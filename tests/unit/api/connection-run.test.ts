/**
 * Switching org during work with several steps (issue #177).
 * Uses the real auth module; only the network (smartFetch) is mocked.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../../src/api/fetch', () => ({
    smartFetch: vi.fn(),
}));

import { smartFetch, type FetchOptions } from '../../../src/api/fetch';
import { ConnectionRun } from '../../../src/api/connection-run';
import { abortBulkIngestJob, executeBulkIngest } from '../../../src/api/bulk-ingest';
import { executeBulkQueryExport } from '../../../src/api/bulk-query';
import { executeAnonymousApex, getObjectDescribe, updateRecord } from '../../../src/api/salesforce';
import { salesforceRequest } from '../../../src/api/salesforce-request';
import { onAuthExpired, setActiveConnection } from '../../../src/auth/auth';
import { createMockConnection } from '../mocks/salesforce';

const orgA = createMockConnection({
    id: 'conn-a',
    label: 'ada@a.example',
    instanceUrl: 'https://a.my.salesforce.com',
    accessToken: 'token-a',
});
const orgB = createMockConnection({
    id: 'conn-b',
    label: 'bob@b.example',
    instanceUrl: 'https://b.my.salesforce.com',
    accessToken: 'token-b',
});

const STOPPED =
    'Stopped because you switched org. Some of it may have gone through. Check ada@a.example (a.my.salesforce.com).';

const STOPPED_READ = 'Stopped because you switched org.';

interface SentRequest {
    method: string;
    url: string;
    token: string;
    connectionId: string | null | undefined;
    body: string;
}

let sent: SentRequest[] = [];

/** Answer every request from its path, running `afterSend` while the request is in flight */
function mockOrg(afterSend: (request: SentRequest) => void | Promise<void> = () => {}) {
    vi.mocked(smartFetch).mockImplementation(async (url, options = {}, connectionId) => {
        const request = {
            method: options.method ?? 'GET',
            url,
            token: options.headers?.Authorization ?? '',
            connectionId,
            body: options.body ?? '',
        };
        sent.push(request);
        await afterSend(request);
        return { success: true, status: 200, data: buildAnswer(url, options) };
    });
}

function buildAnswer(url: string, options: FetchOptions): string {
    if (url.includes('/chatter/users/me')) return '{"id":"005"}';
    if (url.includes('/executeAnonymous/')) return '{"compiled":true,"success":true}';
    if (url.includes('/tooling/query/')) return '{"records":[]}';
    if (url.includes('/tooling/sobjects/')) return '{"id":"new-id"}';
    if (url.includes('/describe')) return '{"label":"Account","fields":[]}';
    if (url.includes('Results') || url.includes('unprocessedrecords')) return 'Id\n1\n';
    if (url.includes('/resultPages')) return '{"done":true,"resultChunks":[]}';
    if (url.includes('/jobs/') && options.method === 'GET') {
        return '{"id":"750","state":"JobComplete"}';
    }
    return '{"id":"750","state":"Open","contentUrl":"services/data/v62.0/jobs/ingest/750/batches"}';
}

const sentToB = () => sent.filter(r => r.url.startsWith(orgB.instanceUrl));
const aborts = () => sent.filter(r => r.body.includes('Aborted'));
const insertAccounts = () =>
    executeBulkIngest({ object: 'Account', operation: 'insert' }, ['Name\nx', 'Name\ny']);

describe('switching org during a run', () => {
    beforeEach(async () => {
        sent = [];
        vi.mocked(smartFetch).mockReset();
        setActiveConnection(null);
        setActiveConnection(orgA);
        await chrome.storage.local.set({ connections: [orgA, orgB] });
    });

    it('does not run debug Apex when switched during trace flag setup', async () => {
        // Setup
        mockOrg(request => {
            if (request.url.includes('TraceFlag')) setActiveConnection(orgB);
        });

        // Test
        const run = executeAnonymousApex('System.debug(1);', undefined, true);

        // Asserts
        await expect(run).rejects.toThrow(STOPPED);
        expect(sent.some(r => r.url.includes('executeAnonymous'))).toBe(false);
        expect(sentToB()).toEqual([]);
    });

    it('aborts the Bulk Job in its own org when a Data Import is switched mid-job', async () => {
        // Setup
        mockOrg(request => {
            if (request.method === 'PUT') setActiveConnection(orgB);
        });

        // Test
        const run = insertAccounts();

        // Asserts
        await expect(run).rejects.toThrow(STOPPED);
        expect(sentToB()).toEqual([]);
        expect(aborts()).toEqual([
            {
                method: 'PATCH',
                url: expect.stringContaining('a.my.salesforce.com'),
                token: 'Bearer token-a',
                connectionId: 'conn-a',
                body: '{"state":"Aborted"}',
            },
        ]);
    });

    it('aborts a Bulk Job whose creation was still in flight', async () => {
        // Setup
        mockOrg(request => {
            if (request.method === 'POST') setActiveConnection(orgB);
        });

        // Test
        const run = insertAccounts();

        // Asserts
        await expect(run).rejects.toThrow(STOPPED);
        expect(sent.map(r => r.method)).toEqual(['POST', 'PATCH']);
        expect(aborts()).toHaveLength(1);
        expect(sentToB()).toEqual([]);
    });

    it('does not create the next Bulk Job when switched between jobs', async () => {
        // Setup
        mockOrg();
        const onProgress = (stage: string) => {
            const created = sent.filter(r => r.method === 'POST').length;
            if (stage === 'creating' && created === 1) setActiveConnection(orgB);
        };

        // Test
        const run = executeBulkIngest(
            { object: 'Account', operation: 'insert' },
            ['Name\nx', 'Name\ny'],
            onProgress
        );

        // Asserts
        await expect(run).rejects.toThrow(STOPPED);
        expect(sent.filter(r => r.method === 'POST')).toHaveLength(1);
        expect(aborts()).toEqual([]);
        expect(sentToB()).toEqual([]);
    });

    it('stays stopped when the user switches back', async () => {
        // Setup
        mockOrg(request => {
            if (request.method === 'PUT') {
                setActiveConnection(orgB);
                setActiveConnection(orgA);
            }
        });

        // Test
        const run = insertAccounts();

        // Asserts
        await expect(run).rejects.toThrow(STOPPED);
        expect(aborts()).toHaveLength(1);
    });

    it('aborts a Bulk Export with the current token of its own Connection', async () => {
        // Setup
        mockOrg(async request => {
            if (request.method !== 'GET') return;
            setActiveConnection(orgB);
            await chrome.storage.local.set({
                connections: [{ ...orgA, accessToken: 'token-a2' }, orgB],
            });
        });

        // Test
        const run = executeBulkQueryExport('SELECT Id FROM Account');

        // Asserts
        await expect(run).rejects.toThrow(STOPPED);
        expect(sentToB()).toEqual([]);
        expect(aborts().map(r => r.token)).toEqual(['Bearer token-a2']);
    });

    it('caches no describe for either org when switched while fields load', async () => {
        // Setup
        mockOrg(() => setActiveConnection(orgB));

        // Test
        const describeRun = getObjectDescribe('Account');

        // Asserts
        await expect(describeRun).rejects.toMatchObject({ message: STOPPED_READ, isRead: true });
        const stored = await chrome.storage.local.get([
            'describeCache_conn-a',
            'describeCache_conn-b',
        ]);
        expect(stored).toEqual({});
    });

    it('lets work waiting on its signal clean up in its own org as soon as the user switches', async () => {
        // Setup
        mockOrg();
        const run = new ConnectionRun();
        let abort = Promise.resolve();
        run.signal.addEventListener('abort', () => {
            abort = abortBulkIngestJob('750', run.forCleanup());
        });

        // Test
        setActiveConnection({ ...orgA, accessToken: 'token-a2' });
        expect(run.signal.aborted).toBe(false);
        setActiveConnection(orgB);
        await abort;

        // Asserts
        expect(run.signal.aborted).toBe(true);
        expect(aborts()).toMatchObject([{ connectionId: 'conn-a', token: 'Bearer token-a' }]);
        expect(sentToB()).toEqual([]);
    });

    it('tells the user to check the old org when a single write is switched', async () => {
        // Setup
        mockOrg(() => setActiveConnection(orgB));

        // Test
        const save = updateRecord('Account', '001', { Name: 'x' });

        // Asserts
        await expect(save).rejects.toMatchObject({ message: STOPPED, isRead: false });
    });

    it('reports a 401 against the Connection the request was made for', async () => {
        // Setup
        const expired: (string | null)[] = [];
        onAuthExpired(connectionId => expired.push(connectionId));
        vi.mocked(smartFetch).mockImplementation(async () => {
            setActiveConnection(orgB);
            return { success: false, status: 401, data: '' };
        });

        // Test
        const request = salesforceRequest('/services/data/');

        // Asserts
        await expect(request).rejects.toThrow(STOPPED_READ);
        expect(expired).toEqual(['conn-a']);
    });

    it('carries on with the new token when the same Connection is refreshed', async () => {
        // Setup
        mockOrg(async request => {
            if (request.method !== 'PUT') return;
            const refreshed = { ...orgA, accessToken: 'token-a2' };
            await chrome.storage.local.set({ connections: [refreshed, orgB] });
            setActiveConnection(refreshed);
        });

        // Test
        const results = await executeBulkIngest({ object: 'Account', operation: 'insert' }, [
            'Name\nx',
        ]);

        // Asserts
        expect(results.successCount).toBe(1);
        const afterUpload = sent.slice(sent.findIndex(r => r.method === 'PUT') + 1);
        expect(new Set(afterUpload.map(r => r.token))).toEqual(new Set(['Bearer token-a2']));
    });
});
