import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

vi.mock('../../../src/api/salesforce-request.js', () => ({
    salesforceRequest: vi.fn(),
}));

import {
    createBulkIngestJob,
    uploadBulkIngestData,
    closeBulkIngestJob,
    getBulkIngestJobStatus,
    getBulkIngestSuccessResults,
    getBulkIngestFailedResults,
    getBulkIngestUnprocessedResults,
    abortBulkIngestJob,
    executeBulkIngest,
} from '../../../src/api/bulk-ingest.js';
import { salesforceRequest } from '../../../src/api/salesforce-request.js';

describe('createBulkIngestJob', () => {
    beforeEach(() => vi.clearAllMocks());

    it('creates job and returns data', async () => {
        const mockJob = {
            id: 'job-001',
            operation: 'insert',
            object: 'Account',
            state: 'Open',
            contentUrl: 'services/data/v62.0/jobs/ingest/job-001/batches',
        };
        vi.mocked(salesforceRequest).mockResolvedValue({ json: mockJob });

        const result = await createBulkIngestJob({ object: 'Account', operation: 'insert' });
        expect(result).toEqual(mockJob);
        expect(salesforceRequest).toHaveBeenCalledWith(
            expect.stringContaining('/jobs/ingest'),
            expect.objectContaining({ method: 'POST' })
        );
    });

    it('includes externalIdFieldName for upsert', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({
            json: { id: 'j1', operation: 'upsert', object: 'Contact', state: 'Open' },
        });
        await createBulkIngestJob({
            object: 'Contact',
            operation: 'upsert',
            externalIdFieldName: 'ExternalId__c',
        });

        const callBody = JSON.parse(vi.mocked(salesforceRequest).mock.calls[0][1]?.body ?? '{}');
        expect(callBody.externalIdFieldName).toBe('ExternalId__c');
    });

    it('throws when no json returned', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({ json: null });
        await expect(
            createBulkIngestJob({ object: 'Account', operation: 'insert' })
        ).rejects.toThrow();
    });
});

describe('uploadBulkIngestData', () => {
    beforeEach(() => vi.clearAllMocks());

    it('PUTs CSV data with text/csv content type', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({ json: null, text: null });

        await uploadBulkIngestData(
            'services/data/v62.0/jobs/ingest/job-001/batches',
            'Id,Name\n001,Test'
        );

        expect(salesforceRequest).toHaveBeenCalledWith(
            '/services/data/v62.0/jobs/ingest/job-001/batches',
            expect.objectContaining({
                method: 'PUT',
                headers: expect.objectContaining({ 'Content-Type': 'text/csv' }),
                responseType: 'text',
            })
        );
    });

    it('throws when upload fails', async () => {
        vi.mocked(salesforceRequest).mockRejectedValue(new Error('Upload failed'));
        await expect(uploadBulkIngestData('content', 'data')).rejects.toThrow('Upload failed');
    });
});

describe('closeBulkIngestJob', () => {
    beforeEach(() => vi.clearAllMocks());

    it('PATCHes job with UploadComplete state', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({
            json: { id: 'job-001', state: 'UploadComplete' },
        });

        const result = await closeBulkIngestJob('job-001');
        expect(result.state).toBe('UploadComplete');
        expect(salesforceRequest).toHaveBeenCalledWith(
            expect.stringContaining('job-001'),
            expect.objectContaining({
                method: 'PATCH',
                body: expect.stringContaining('UploadComplete'),
            })
        );
    });
});

describe('getBulkIngestJobStatus', () => {
    beforeEach(() => vi.clearAllMocks());

    it('returns job status', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({
            json: { id: 'job-001', state: 'InProgress', numberRecordsProcessed: 50 },
        });

        const result = await getBulkIngestJobStatus('job-001');
        expect(result.state).toBe('InProgress');
        expect(result.numberRecordsProcessed).toBe(50);
    });
});

describe('result CSV fetchers', () => {
    beforeEach(() => vi.clearAllMocks());

    it('getBulkIngestSuccessResults fetches correct endpoint', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({ json: null, text: 'Id,Name\n001,T' });

        const result = await getBulkIngestSuccessResults('job-001');
        expect(result).toBe('Id,Name\n001,T');
        expect(salesforceRequest).toHaveBeenCalledWith(
            expect.stringContaining('successfulResults'),
            expect.objectContaining({ headers: expect.objectContaining({ Accept: 'text/csv' }) })
        );
    });

    it('getBulkIngestFailedResults fetches correct endpoint', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({
            json: null,
            text: 'sf__Id,sf__Error\n001,err',
        });

        await getBulkIngestFailedResults('job-001');
        expect(salesforceRequest).toHaveBeenCalledWith(
            expect.stringContaining('failedResults'),
            expect.any(Object)
        );
    });

    it('getBulkIngestUnprocessedResults fetches correct endpoint', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({ json: null, text: '' });

        await getBulkIngestUnprocessedResults('job-001');
        expect(salesforceRequest).toHaveBeenCalledWith(
            expect.stringContaining('unprocessedrecords'),
            expect.any(Object)
        );
    });
});

describe('a job Salesforce no longer has', () => {
    beforeEach(() => vi.resetAllMocks());

    // salesforceRequest returns a 404 instead of throwing
    const notFound = { status: 404, json: [{ errorCode: 'NOT_FOUND' }], text: 'NOT_FOUND' };

    it('rejects rather than reading the error as a status or as result rows', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue(notFound as never);

        await expect(getBulkIngestJobStatus('job-001')).rejects.toThrow('No job status');
        await expect(getBulkIngestSuccessResults('job-001')).rejects.toThrow(
            'No successfulResults'
        );
    });
});

describe('abortBulkIngestJob', () => {
    beforeEach(() => vi.clearAllMocks());

    it('PATCHes job with Aborted state', async () => {
        vi.mocked(salesforceRequest).mockResolvedValue({ json: null });

        await abortBulkIngestJob('job-001');
        expect(salesforceRequest).toHaveBeenCalledWith(
            expect.stringContaining('job-001'),
            expect.objectContaining({
                method: 'PATCH',
                body: expect.stringContaining('Aborted'),
            })
        );
    });
});

type Stage = 'create' | 'upload' | 'close' | 'status' | 'results' | 'abort';

interface Call {
    stage: Stage;
    jobId: string;
    /** 1-based count of calls at this stage for this job */
    attempt: number;
    endpoint: string;
}

interface Reply {
    state?: string;
    processed?: number;
    error?: string;
}

/**
 * A stand-in Salesforce that keeps Bulk Job state, so tests read as events.
 * Each job's CSV rows succeed when it completes. `on` can cancel, throw or change a reply.
 */
function fakeSalesforce(on: (call: Call) => Reply | void = () => {}) {
    const jobs = new Map<string, { state: string; csv: string }>();
    const log: string[] = [];
    const attempts = new Map<string, number>();

    vi.mocked(salesforceRequest).mockImplementation(async (endpoint, options = {}) => {
        const method = options.method ?? 'GET';
        const body = options.body ?? '';
        const jobId = endpoint.match(/j\d+/)?.[0] ?? `j${jobs.size + 1}`;
        let stage: Stage = 'status';
        if (method === 'POST') stage = 'create';
        else if (method === 'PUT') stage = 'upload';
        else if (body.includes('UploadComplete')) stage = 'close';
        else if (body.includes('Aborted')) stage = 'abort';
        else if (/Results|unprocessed/.test(endpoint)) stage = 'results';

        const attempt = (attempts.get(`${stage} ${jobId}`) ?? 0) + 1;
        attempts.set(`${stage} ${jobId}`, attempt);
        log.push(`${stage} ${jobId}`);
        if (stage === 'create') jobs.set(jobId, { state: 'Open', csv: '' });
        const job = jobs.get(jobId)!;
        const reply = on({ stage, jobId, attempt, endpoint }) ?? {};
        if (reply.error) throw new Error(reply.error);

        if (stage === 'upload') job.csv = body;
        if (stage === 'abort') job.state = 'Aborted';
        // As in Salesforce, an aborted job stays aborted
        if (job.state !== 'Aborted') {
            if (stage === 'close') job.state = 'UploadComplete';
            if (stage === 'status') job.state = reply.state ?? 'JobComplete';
        } else if (stage === 'close') {
            throw new Error('Job is not open');
        }

        const rows = job.csv.split('\n').slice(1);
        let text = '';
        if (endpoint.endsWith('successfulResults') && job.state === 'JobComplete') {
            text = ['sf__Id,Name', ...rows.map(row => `001,${row}`)].join('\n');
        }
        if (endpoint.endsWith('unprocessedrecords') && job.state !== 'JobComplete') {
            text = job.csv;
        }
        return {
            status: 200,
            json: {
                id: jobId,
                contentUrl: `services/data/v62.0/jobs/ingest/${jobId}/batches`,
                state: job.state,
                numberRecordsProcessed: reply.processed,
            },
            text,
        } as never;
    });

    return log;
}

const CONFIG = { object: 'Account', operation: 'insert' as const };
// 2, 1 and 1 rows
const JOB_CSVS = ['Name\na\nb', 'Name\nc', 'Name\nd'];

describe('executeBulkIngest', () => {
    beforeEach(() => vi.resetAllMocks());
    afterEach(() => vi.useRealTimers());

    it('completes every job and joins their results under one header', async () => {
        // Setup
        fakeSalesforce();

        // Test
        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS);

        // Asserts
        expect(outcome).toMatchObject({
            status: 'complete',
            jobCount: 3,
            finishedJobCount: 3,
            successCount: 4,
            notSentCount: 0,
            unknownCount: 0,
            problems: [],
        });
        expect(outcome.successCsv).toBe('sf__Id,Name\n001,a\n001,b\n001,c\n001,d');
    });

    it('sends nothing when cancelled before the run starts', async () => {
        const log = fakeSalesforce();
        const controller = new AbortController();
        controller.abort();

        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS, { signal: controller.signal });

        expect(log).toEqual([]);
        expect(outcome).toMatchObject({ status: 'cancelled', notSentCount: 4 });
    });

    it.each(['create', 'upload'] as const)(
        'aborts the job and never processes it when cancelled during %s',
        async cancelStage => {
            const controller = new AbortController();
            const log = fakeSalesforce(({ stage }) => {
                if (stage === cancelStage) controller.abort();
            });

            const outcome = await executeBulkIngest(CONFIG, JOB_CSVS, {
                signal: controller.signal,
            });

            expect(log).toContain('abort j1');
            expect(log).not.toContain('close j1');
            expect(log).not.toContain('create j2');
            expect(outcome).toMatchObject({
                status: 'cancelled',
                finishedJobCount: 0,
                notSentCount: 4,
                unknownCount: 0,
                problems: [],
            });
        }
    );

    it.each(['close', 'status'] as const)(
        'aborts and still fetches results when cancelled during %s',
        async cancelStage => {
            const controller = new AbortController();
            const log = fakeSalesforce(({ stage, attempt }) => {
                if (stage === cancelStage && attempt === 1) {
                    controller.abort();
                    return { state: 'InProgress' };
                }
            });

            const outcome = await executeBulkIngest(CONFIG, JOB_CSVS, {
                signal: controller.signal,
            });

            expect(log).toContain('abort j1');
            expect(log).not.toContain('create j2');
            expect(outcome.status).toBe('cancelled');
            // Job 1's two rows come back as unprocessed; jobs 2 and 3 were never sent
            expect(outcome).toMatchObject({ notSentCount: 2 });
            expect(outcome.unprocessedCount + outcome.unknownCount).toBe(2);
        }
    );

    it('wakes from the poll wait as soon as it is cancelled', async () => {
        vi.useFakeTimers();
        const controller = new AbortController();
        const log = fakeSalesforce(({ stage }) => {
            if (stage === 'status') return { state: 'InProgress' };
        });
        const run = executeBulkIngest(CONFIG, ['Name\na'], { signal: controller.signal });
        await vi.advanceTimersByTimeAsync(100);

        controller.abort();
        await vi.advanceTimersByTimeAsync(0);

        expect(log).toContain('abort j1');
        await expect(run).resolves.toMatchObject({ status: 'cancelled' });
    });

    it('keeps the results when cancelled while fetching them, and starts no more jobs', async () => {
        const controller = new AbortController();
        const log = fakeSalesforce(({ stage }) => {
            if (stage === 'results') controller.abort();
        });

        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS, { signal: controller.signal });

        expect(log).not.toContain('abort j1');
        expect(log).not.toContain('create j2');
        expect(outcome).toMatchObject({
            status: 'cancelled',
            finishedJobCount: 1,
            successCount: 2,
            notSentCount: 2,
        });
    });

    it('does not create the next job when cancelled between jobs', async () => {
        const controller = new AbortController();
        const log = fakeSalesforce();

        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS, {
            signal: controller.signal,
            onProgress: message => {
                if (message.startsWith('Fetching')) controller.abort();
            },
        });

        expect(log).not.toContain('create j2');
        expect(outcome).toMatchObject({ status: 'cancelled', successCount: 2 });
    });

    it('keeps the results of finished jobs when a later job fails', async () => {
        const log = fakeSalesforce(({ stage, jobId }) => {
            if (stage === 'status' && jobId === 'j3') return { state: 'Failed' };
        });

        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS);

        expect(log).toContain('results j3');
        expect(outcome).toMatchObject({
            status: 'partly-complete',
            finishedJobCount: 2,
            successCount: 3,
            unprocessedCount: 1,
            problems: ['Bulk Job 3 of 3 failed: Salesforce reported it as Failed'],
        });
        expect(outcome.successCsv).toBe('sf__Id,Name\n001,a\n001,b\n001,c');
    });

    it('aborts a job whose upload fails and reports the run as failed', async () => {
        const log = fakeSalesforce(({ stage }) => {
            if (stage === 'upload') return { error: 'Too large' };
        });

        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS);

        expect(log).toContain('abort j1');
        expect(outcome).toMatchObject({
            status: 'failed',
            notSentCount: 4,
            problems: ['Bulk Job 1 of 3 failed: Too large (sftools aborted it)'],
        });
    });

    it('says which results could not be fetched and keeps the others', async () => {
        fakeSalesforce(({ stage, jobId, endpoint }) => {
            if (stage === 'results' && jobId === 'j1' && endpoint.endsWith('successfulResults')) {
                return { error: 'Network error' };
            }
        });

        const outcome = await executeBulkIngest(CONFIG, JOB_CSVS);

        expect(outcome).toMatchObject({
            status: 'complete',
            successCount: 2,
            unknownCount: 2,
            problems: ['Could not get the successful rows of Bulk Job 1 of 3: Network error'],
        });
        expect(outcome.successCsv).toBe('sf__Id,Name\n001,c\n001,d');
    });

    it('lets a slow job run while its record count keeps rising', async () => {
        vi.useFakeTimers();
        // 400 polls at 2 seconds is over 13 minutes
        const log = fakeSalesforce(({ stage, attempt }) => {
            if (stage === 'status' && attempt <= 400) {
                return { state: 'InProgress', processed: attempt };
            }
        });

        const run = executeBulkIngest(CONFIG, ['Name\na']);
        await vi.runAllTimersAsync();

        await expect(run).resolves.toMatchObject({ status: 'complete', successCount: 1 });
        expect(log).not.toContain('abort j1');
    });

    it('aborts a job that shows no progress for 10 minutes', async () => {
        vi.useFakeTimers();
        const log = fakeSalesforce(({ stage, attempt }) => {
            // The last status read, after the abort, shows where Salesforce left the job
            if (stage === 'status' && attempt <= 301) return { state: 'InProgress', processed: 0 };
            if (stage === 'status') return { state: 'Aborted' };
        });

        const run = executeBulkIngest(CONFIG, ['Name\na']);
        await vi.advanceTimersByTimeAsync(9 * 60 * 1000);
        expect(log).not.toContain('abort j1');
        await vi.runAllTimersAsync();

        await expect(run).resolves.toMatchObject({
            status: 'failed',
            problems: ['The Bulk Job failed: No progress for 10 minutes (sftools aborted it)'],
        });
    });

    it('carries on after a status check that fails once', async () => {
        vi.useFakeTimers();
        fakeSalesforce(({ stage, attempt }) => {
            if (stage === 'status' && attempt === 1) return { error: 'Network error' };
        });

        const run = executeBulkIngest(CONFIG, ['Name\na']);
        await vi.runAllTimersAsync();

        await expect(run).resolves.toMatchObject({ status: 'complete' });
    });

    it('leaves a job running, and says so, when its status cannot be read', async () => {
        vi.useFakeTimers();
        const log = fakeSalesforce(({ stage }) => {
            if (stage === 'status') return { error: 'Network error' };
        });

        const run = executeBulkIngest(CONFIG, ['Name\na']);
        await vi.runAllTimersAsync();
        const outcome = await run;

        expect(log).not.toContain('abort j1');
        expect(outcome).toMatchObject({ status: 'failed', unknownCount: 1, notSentCount: 0 });
        expect(outcome.problems[1]).toContain('(j1) may still be running');
    });

    it('warns that a job may still be running when the abort on cancel fails', async () => {
        const controller = new AbortController();
        fakeSalesforce(({ stage }) => {
            if (stage === 'abort') return { error: 'Network error' };
            if (stage === 'status') {
                controller.abort();
                return { state: 'InProgress' };
            }
        });

        const outcome = await executeBulkIngest(CONFIG, ['Name\na'], {
            signal: controller.signal,
        });

        expect(outcome).toMatchObject({ status: 'cancelled', unknownCount: 1 });
        expect(outcome.problems).toEqual([
            'The Bulk Job (j1) may still be running. Check Bulk Data Load Jobs in Salesforce Setup.',
        ]);
    });
});
