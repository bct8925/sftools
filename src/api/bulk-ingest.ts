// Bulk Ingest API v2 — Functions for CSV data import operations

import type { BulkIngestJob, BulkIngestOperation, BulkIngestResults } from '../types/salesforce';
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
    if (!response.json) {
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
// Single-Job Lifecycle
// ============================================================

interface ProgressArgs {
    stage: string;
    message: string;
}

/**
 * Run the full lifecycle for a single CSV chunk:
 * create → upload → close → poll → fetch results
 */
async function runSingleJob(
    run: ConnectionRun,
    config: { object: string; operation: BulkIngestOperation; externalIdFieldName?: string },
    csvChunk: string,
    jobIndex: number,
    totalJobs: number,
    onProgress?: (args: ProgressArgs) => void,
    cancelledRef?: { current: boolean },
    activeJobIdRef?: { current: string | null }
): Promise<{ successCsv: string; failureCsv: string; unprocessedCsv: string; job: BulkIngestJob }> {
    const jobLabel = totalJobs > 1 ? ` (job ${jobIndex + 1}/${totalJobs})` : '';

    onProgress?.({ stage: 'creating', message: `Creating import job${jobLabel}...` });
    const job = await createBulkIngestJob(config, run);
    if (activeJobIdRef) activeJobIdRef.current = job.id;

    try {
        return await processJob(run, job, csvChunk, jobLabel, onProgress);
    } catch (error) {
        if (run.isStopped) {
            await abortBulkIngestJob(job.id, run.forCleanup()).catch(() => {
                /* ignore */
            });
        }
        throw error;
    }
}

/** Upload → close → poll → fetch results for a job that exists */
async function processJob(
    run: ConnectionRun,
    job: BulkIngestJob,
    csvChunk: string,
    jobLabel: string,
    onProgress?: (args: ProgressArgs) => void
): Promise<{ successCsv: string; failureCsv: string; unprocessedCsv: string; job: BulkIngestJob }> {
    onProgress?.({ stage: 'uploading', message: `Uploading CSV${jobLabel}...` });
    if (!job.contentUrl) throw new Error(`Job ${job.id} has no contentUrl`);
    await uploadBulkIngestData(job.contentUrl, csvChunk, run);

    onProgress?.({ stage: 'closing', message: `Processing${jobLabel}...` });
    await closeBulkIngestJob(job.id, run);

    // Poll until terminal state
    const pollInterval = 2000;
    const maxAttempts = 150;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
        const status = await getBulkIngestJobStatus(job.id, run);

        if (status.numberRecordsProcessed !== undefined) {
            onProgress?.({
                stage: 'processing',
                message: `Processing${jobLabel}: ${status.numberRecordsProcessed} records...`,
            });
        }

        if (status.state === 'JobComplete') {
            onProgress?.({ stage: 'fetching-results', message: `Fetching results${jobLabel}...` });

            const [successCsv, failureCsv, unprocessedCsv] = await Promise.all([
                getBulkIngestSuccessResults(job.id, run),
                getBulkIngestFailedResults(job.id, run),
                getBulkIngestUnprocessedResults(job.id, run),
            ]);
            return { successCsv, failureCsv, unprocessedCsv, job: status };
        }

        if (status.state === 'Failed' || status.state === 'Aborted') {
            throw new Error(
                `Bulk ingest ${status.state.toLowerCase()}${jobLabel}: ${status.errorMessage ?? 'Unknown error'}`
            );
        }

        await new Promise<void>(resolve => setTimeout(resolve, pollInterval));
    }

    // Timed out — abort and throw
    await abortBulkIngestJob(job.id, run.forCleanup()).catch(() => {
        /* ignore */
    });
    throw new Error(`Bulk ingest timed out${jobLabel}`);
}

// ============================================================
// Orchestrator
// ============================================================

/**
 * Execute a full bulk ingest: splits CSV into chunks, runs each job sequentially,
 * aggregates results, and reports progress. Supports cancellation via cancelledRef.
 */
export async function executeBulkIngest(
    config: { object: string; operation: BulkIngestOperation; externalIdFieldName?: string },
    csvChunks: string[],
    onProgress?: (stage: string, message: string) => void,
    cancelledRef?: { current: boolean },
    activeJobIdRef?: { current: string | null }
): Promise<BulkIngestResults> {
    const progressCallback = onProgress
        ? (args: ProgressArgs) => onProgress(args.stage, args.message)
        : undefined;

    const run = new ConnectionRun();
    const totalJobs = csvChunks.length;

    const allSuccess: string[] = [];
    const allFailure: string[] = [];
    const allUnprocessed: string[] = [];
    let totalSuccess = 0;
    let totalFailure = 0;
    let totalUnprocessed = 0;

    for (let i = 0; i < csvChunks.length; i++) {
        if (cancelledRef?.current) {
            throw new Error('Import cancelled by user');
        }

        const { successCsv, failureCsv, unprocessedCsv } = await runSingleJob(
            run,
            config,
            csvChunks[i],
            i,
            totalJobs,
            progressCallback,
            cancelledRef,
            activeJobIdRef
        );

        // First job keeps the header; subsequent jobs strip it
        if (i === 0) {
            allSuccess.push(successCsv);
            allFailure.push(failureCsv);
            allUnprocessed.push(unprocessedCsv);
        } else {
            allSuccess.push(stripCsvHeader(successCsv));
            allFailure.push(stripCsvHeader(failureCsv));
            allUnprocessed.push(stripCsvHeader(unprocessedCsv));
        }

        // Count rows from the original (with header) for accuracy
        totalSuccess += countCsvDataRows(successCsv);
        totalFailure += countCsvDataRows(failureCsv);
        totalUnprocessed += countCsvDataRows(unprocessedCsv);
    }

    onProgress?.(
        'complete',
        `Import complete: ${totalSuccess} succeeded, ${totalFailure} failed, ${totalUnprocessed} unprocessed`
    );

    return {
        successCsv: allSuccess.join(''),
        failureCsv: allFailure.join(''),
        unprocessedCsv: allUnprocessed.join(''),
        successCount: totalSuccess,
        failureCount: totalFailure,
        unprocessedCount: totalUnprocessed,
    };
}
