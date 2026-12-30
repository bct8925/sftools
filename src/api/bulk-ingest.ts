// Bulk Ingest API v2 — Functions for CSV data import operations

import type {
    BulkIngestJob,
    BulkIngestJobState,
    BulkIngestOperation,
    BulkIngestResults,
    DataImportOutcome,
    DataImportStatus,
} from '../types/salesforce';
import { countCsvDataRows, stripCsvHeader } from '../lib/csv-parse';
import { ConnectionRun } from './connection-run';
import { API_VERSION } from './constants';
import { salesforceRequest } from './salesforce-request';

// ============================================================
// Individual Job Operations
// ============================================================

/**
 * Create a Bulk API v2 ingest job
 */
export async function createBulkIngestJob(
    config: {
        object: string;
        operation: BulkIngestOperation;
        externalIdFieldName?: string;
    },
    run?: ConnectionRun
): Promise<BulkIngestJob> {
    const body: Record<string, string> = {
        object: config.object,
        operation: config.operation,
        contentType: 'CSV',
        lineEnding: 'LF',
    };
    if (config.externalIdFieldName) {
        body.externalIdFieldName = config.externalIdFieldName;
    }

    const response = await salesforceRequest<BulkIngestJob>(
        `/services/data/v${API_VERSION}/jobs/ingest`,
        {
            run,
            keepLateAnswer: true,
            method: 'POST',
            body: JSON.stringify(body),
        }
    );
    if (!response.json) {
        throw new Error('No job data returned from bulk ingest API');
    }
    return response.json;
}

/**
 * Upload CSV data to a Bulk API v2 ingest job.
 */
export async function uploadBulkIngestData(
    contentUrl: string,
    csvData: string,
    run?: ConnectionRun
): Promise<void> {
    await salesforceRequest(`/${contentUrl}`, {
        run,
        method: 'PUT',
        headers: {
            'Content-Type': 'text/csv',
            Accept: 'application/json',
        },
        body: csvData,
        responseType: 'text',
    });
}

/**
 * Close a Bulk API v2 ingest job (marks upload as complete, begins processing)
 */
export async function closeBulkIngestJob(
    jobId: string,
    run?: ConnectionRun
): Promise<BulkIngestJob> {
    const response = await salesforceRequest<BulkIngestJob>(
        `/services/data/v${API_VERSION}/jobs/ingest/${jobId}`,
        {
            run,
            method: 'PATCH',
            body: JSON.stringify({ state: 'UploadComplete' }),
        }
    );
    if (!response.json) {
        throw new Error(`No job data returned when closing job ${jobId}`);
    }
    return response.json;
}

/**
 * Get the status of a Bulk API v2 ingest job
 */
export async function getBulkIngestJobStatus(
    jobId: string,
    run?: ConnectionRun
): Promise<BulkIngestJob> {
    const response = await salesforceRequest<BulkIngestJob>(
        `/services/data/v${API_VERSION}/jobs/ingest/${jobId}`,
        { run }
    );
    // salesforceRequest lets a 404 through, with an error list for a body
    if (!response.json?.state) {
        throw new Error(`No job status returned for job ${jobId}`);
    }
    return response.json;
}

/**
 * Get the success result CSV for a completed Bulk API v2 ingest job.
 */
export async function getBulkIngestSuccessResults(
    jobId: string,
    run?: ConnectionRun
): Promise<string> {
    return fetchResultCsv(jobId, 'successfulResults', run);
}

/**
 * Get the failure result CSV for a completed Bulk API v2 ingest job
 */
export async function getBulkIngestFailedResults(
    jobId: string,
    run?: ConnectionRun
): Promise<string> {
    return fetchResultCsv(jobId, 'failedResults', run);
}

/**
 * Get the unprocessed record CSV for a completed Bulk API v2 ingest job
 */
export async function getBulkIngestUnprocessedResults(
    jobId: string,
    run?: ConnectionRun
): Promise<string> {
    return fetchResultCsv(jobId, 'unprocessedrecords', run);
}

async function fetchResultCsv(
    jobId: string,
    endpoint: string,
    run?: ConnectionRun
): Promise<string> {
    const response = await salesforceRequest(
        `/services/data/v${API_VERSION}/jobs/ingest/${jobId}/${endpoint}`,
        {
            headers: { Accept: 'text/csv' },
            responseType: 'text',
            run,
        }
    );
    // salesforceRequest lets a 404 through; its body is an error, not result rows
    if (response.status === 404) {
        throw new Error(`No ${endpoint} found for job ${jobId}`);
    }
    return response.text ?? '';
}

/**
 * Abort a Bulk API v2 ingest job
 */
export async function abortBulkIngestJob(jobId: string, run?: ConnectionRun): Promise<void> {
    await salesforceRequest(`/services/data/v${API_VERSION}/jobs/ingest/${jobId}`, {
        run,
        method: 'PATCH',
        body: JSON.stringify({ state: 'Aborted' }),
    });
}

// ============================================================
// One Bulk Job
// ============================================================

type BulkJobConfig = {
    object: string;
    operation: BulkIngestOperation;
    externalIdFieldName?: string;
};

type ProgressHandler = (message: string) => void;

type ResultCsvs = Pick<BulkIngestResults, 'successCsv' | 'failureCsv' | 'unprocessedCsv'>;

interface BulkJobRun {
    end: 'finished' | 'cancelled' | 'failed';
    /** True once Salesforce was asked to process the rows, so some may be in the org */
    isSubmitted: boolean;
    results: ResultCsvs;
    problems: string[];
}

interface TrackedJob {
    name: string;
    id: string | null;
    isSubmitted: boolean;
}

const POLL_INTERVAL_MS = 2000;
// 10 minutes with no change in state or record counts
const MAX_IDLE_POLLS = 300;
const MAX_STATUS_ERRORS = 5;
const NO_RESULTS: ResultCsvs = { successCsv: '', failureCsv: '', unprocessedCsv: '' };

/** Salesforce couldn't be asked about a job, which says nothing about how the job is doing */
class StatusCheckError extends Error {}

function isTerminal(state?: BulkIngestJobState): boolean {
    return state === 'JobComplete' || state === 'Failed' || state === 'Aborted';
}

/** Wait, but wake at once when the run is cancelled */
function delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise(resolve => {
        const wake = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', wake);
            resolve();
        };
        const timer = setTimeout(wake, ms);
        signal?.addEventListener('abort', wake);
    });
}

/** Poll until the job ends. Throws on cancel, on a stall, or when the status can't be read. */
async function waitForBulkJob(
    run: ConnectionRun,
    job: TrackedJob,
    jobId: string,
    signal?: AbortSignal,
    onProgress?: ProgressHandler
): Promise<BulkIngestJob> {
    let lastSeen = '';
    let idlePolls = 0;
    let errorCount = 0;

    while (idlePolls < MAX_IDLE_POLLS) {
        signal?.throwIfAborted();
        try {
            const status = await getBulkIngestJobStatus(jobId, run);
            errorCount = 0;
            if (isTerminal(status.state)) {
                return status;
            }

            const seen = `${status.state}:${status.numberRecordsProcessed}:${status.numberRecordsFailed}`;
            idlePolls = seen === lastSeen ? idlePolls + 1 : 0;
            lastSeen = seen;
            if (status.numberRecordsProcessed !== undefined && !signal?.aborted) {
                onProgress?.(`Processing ${job.name}: ${status.numberRecordsProcessed} records...`);
            }
        } catch (err) {
            idlePolls++;
            if (++errorCount >= MAX_STATUS_ERRORS) {
                throw new StatusCheckError((err as Error).message);
            }
        }
        await delay(POLL_INTERVAL_MS, signal);
    }

    throw new Error('No progress for 10 minutes');
}

/** Create, upload, close and wait. Records on `job` how far it got, for when this throws. */
async function driveBulkJob(
    run: ConnectionRun,
    job: TrackedJob,
    config: BulkJobConfig,
    csv: string,
    signal?: AbortSignal,
    onProgress?: ProgressHandler
): Promise<BulkIngestJob> {
    onProgress?.(`Creating ${job.name}...`);
    const { id, contentUrl } = await createBulkIngestJob(config, run);
    job.id = id;
    signal?.throwIfAborted();

    onProgress?.(`Uploading CSV for ${job.name}...`);
    if (!contentUrl) {
        throw new Error(`Job ${id} has no contentUrl`);
    }
    await uploadBulkIngestData(contentUrl, csv, run);
    signal?.throwIfAborted();

    onProgress?.(`Processing ${job.name}...`);
    // Set before the request: a close whose answer is lost may still have landed
    job.isSubmitted = true;
    await closeBulkIngestJob(id, run);

    return waitForBulkJob(run, job, id, signal, onProgress);
}

function capitalize(text: string): string {
    return text[0].toUpperCase() + text.slice(1);
}

function tryAbort(run: ConnectionRun, jobId: string): Promise<boolean> {
    return abortBulkIngestJob(jobId, run.forCleanup()).then(
        () => true,
        () => false
    );
}

/** After a job stops early: abort it if asked, then find out where Salesforce left it */
async function settleBulkJob(
    run: ConnectionRun,
    job: TrackedJob,
    shouldAbort: boolean,
    cancelAbort: Promise<boolean> | null
): Promise<{ state?: BulkIngestJobState; isAborted: boolean }> {
    if (!job.id) {
        return { isAborted: false };
    }

    const isAborted = shouldAbort && ((await cancelAbort) || (await tryAbort(run, job.id)));
    if (!job.isSubmitted) {
        return { isAborted };
    }

    const state = await getBulkIngestJobStatus(job.id, run.forCleanup()).then(
        status => status.state,
        () => undefined
    );
    return { state, isAborted };
}

async function fetchJobResults(
    run: ConnectionRun,
    jobId: string,
    jobName: string
): Promise<{ results: ResultCsvs; problems: string[] }> {
    const fetches = [
        { key: 'successCsv', rows: 'successful', fetch: getBulkIngestSuccessResults },
        { key: 'failureCsv', rows: 'failed', fetch: getBulkIngestFailedResults },
        { key: 'unprocessedCsv', rows: 'unprocessed', fetch: getBulkIngestUnprocessedResults },
    ] as const;
    const settled = await Promise.allSettled(
        fetches.map(({ fetch }) => fetch(jobId, run.forCleanup()))
    );

    const results = { ...NO_RESULTS };
    const problems: string[] = [];
    settled.forEach((outcome, i) => {
        const { key, rows } = fetches[i];
        if (outcome.status === 'fulfilled') {
            results[key] = outcome.value;
            return;
        }
        const reason = (outcome.reason as Error).message;
        problems.push(`Could not get the ${rows} rows of ${jobName}: ${reason}`);
    });
    return { results, problems };
}

/** Run one Bulk Job from creation to results. Never rejects: what went wrong is in the return. */
async function runBulkJob(
    run: ConnectionRun,
    jobName: string,
    config: BulkJobConfig,
    csv: string,
    signal?: AbortSignal,
    onProgress?: ProgressHandler
): Promise<BulkJobRun> {
    const job: TrackedJob = { name: jobName, id: null, isSubmitted: false };
    let cancelAbort: Promise<boolean> | null = null;
    // Abort as soon as the user cancels, without waiting for the request in flight
    const abortOnCancel = () => {
        if (job.id) cancelAbort = tryAbort(run, job.id);
    };
    signal?.addEventListener('abort', abortOnCancel);

    let end: BulkJobRun['end'] = 'finished';
    let state: BulkIngestJobState | undefined;
    let isAborted = false;
    const problems: string[] = [];

    try {
        const status = await driveBulkJob(run, job, config, csv, signal, onProgress);
        state = status.state;
        if (state !== 'JobComplete') {
            end = signal?.aborted ? 'cancelled' : 'failed';
            const reason = status.errorMessage ?? `Salesforce reported it as ${state}`;
            if (end === 'failed') problems.push(`${capitalize(jobName)} failed: ${reason}`);
        }
    } catch (err) {
        end = signal?.aborted ? 'cancelled' : 'failed';
        // A job we merely lost sight of may be working fine, so leave it running
        const shouldAbort = end === 'cancelled' || !(err instanceof StatusCheckError);
        const settled = await settleBulkJob(run, job, shouldAbort, cancelAbort);
        ({ state, isAborted } = settled);

        if (state === 'JobComplete') {
            end = 'finished';
        } else if (end === 'failed') {
            const action = isAborted ? ' (sftools aborted it)' : '';
            problems.push(`${capitalize(jobName)} failed: ${(err as Error).message}${action}`);
        }

        if (job.isSubmitted && state !== 'Open' && !isAborted && !isTerminal(state)) {
            problems.push(
                `${capitalize(jobName)} (${job.id}) may still be running. Check Bulk Data Load Jobs in Salesforce Setup.`
            );
        }
    } finally {
        signal?.removeEventListener('abort', abortOnCancel);
    }

    // A job Salesforce still shows as Open was never asked to process its rows
    const isSubmitted = job.isSubmitted && state !== 'Open';
    // A job left running has no results to give yet
    if (!isSubmitted || !(isAborted || isTerminal(state))) {
        return { end, isSubmitted, results: NO_RESULTS, problems };
    }

    if (!signal?.aborted) onProgress?.(`Fetching results of ${jobName}...`);
    const fetched = await fetchJobResults(run, job.id!, jobName);
    return {
        end,
        isSubmitted,
        results: fetched.results,
        problems: [...problems, ...fetched.problems],
    };
}

// ============================================================
// Data Import Run
// ============================================================

/** Join two result CSVs under one header row */
function appendCsv(combined: string, csv: string): string {
    if (!combined) {
        return csv;
    }

    const rows = stripCsvHeader(csv);
    if (!rows) {
        return combined;
    }

    return `${combined}${combined.endsWith('\n') ? '' : '\n'}${rows}`;
}

function getStatus(jobCsvs: string[], runs: BulkJobRun[], successCount: number): DataImportStatus {
    const finished = runs.filter(run => run.end === 'finished').length;
    if (finished === jobCsvs.length) {
        return 'complete';
    }
    // A run that stopped without a failed job was stopped by the user
    if (runs.at(-1)?.end !== 'failed') {
        return 'cancelled';
    }
    return finished > 0 || successCount > 0 ? 'partly-complete' : 'failed';
}

function buildOutcome(jobCsvs: string[], runs: BulkJobRun[]): DataImportOutcome {
    const results = { ...NO_RESULTS };
    const counts = {
        successCount: 0,
        failureCount: 0,
        unprocessedCount: 0,
        unknownCount: 0,
        notSentCount: 0,
    };

    jobCsvs.forEach((csv, i) => {
        const rowCount = countCsvDataRows(csv);
        const run = runs[i];
        if (!run?.isSubmitted) {
            counts.notSentCount += rowCount;
            return;
        }

        const succeeded = countCsvDataRows(run.results.successCsv);
        const failed = countCsvDataRows(run.results.failureCsv);
        const unprocessed = countCsvDataRows(run.results.unprocessedCsv);
        counts.successCount += succeeded;
        counts.failureCount += failed;
        counts.unprocessedCount += unprocessed;
        counts.unknownCount += Math.max(0, rowCount - succeeded - failed - unprocessed);

        results.successCsv = appendCsv(results.successCsv, run.results.successCsv);
        results.failureCsv = appendCsv(results.failureCsv, run.results.failureCsv);
        results.unprocessedCsv = appendCsv(results.unprocessedCsv, run.results.unprocessedCsv);
    });

    return {
        ...results,
        ...counts,
        status: getStatus(jobCsvs, runs, counts.successCount),
        jobCount: jobCsvs.length,
        finishedJobCount: runs.filter(run => run.end === 'finished').length,
        problems: runs.flatMap(run => run.problems),
    };
}

/**
 * Run a Data Import: one Bulk Job per CSV, in order, stopping at the first that doesn't finish.
 * Each CSV has its own header row. Abort `signal` to cancel at any stage.
 * Resolves with the results collected so far, unless the user switched org: that cancels the
 * run the same way, then rejects, so that nothing of it is shown under the new org.
 */
export async function executeBulkIngest(
    config: BulkJobConfig,
    jobCsvs: string[],
    { signal: cancel, onProgress }: { signal?: AbortSignal; onProgress?: ProgressHandler } = {}
): Promise<DataImportOutcome> {
    const run = new ConnectionRun();
    const signal = cancel ? AbortSignal.any([cancel, run.signal]) : run.signal;
    const announceCancel = () => onProgress?.('Cancelling Data Import...');
    signal.addEventListener('abort', announceCancel);

    const runs: BulkJobRun[] = [];
    for (const [i, csv] of jobCsvs.entries()) {
        if (signal.aborted) break;

        const jobName =
            jobCsvs.length > 1 ? `Bulk Job ${i + 1} of ${jobCsvs.length}` : 'the Bulk Job';
        const jobRun = await runBulkJob(run, jobName, config, csv, signal, onProgress);
        runs.push(jobRun);
        if (jobRun.end !== 'finished') break;
    }

    signal.removeEventListener('abort', announceCancel);
    run.assertActive();
    return buildOutcome(jobCsvs, runs);
}
