// Wording for how a Data Import ended
import type { DataImportOutcome, DataImportStatus } from '../../types/salesforce';

const STATUS_LABELS: Record<DataImportStatus, string> = {
    complete: 'complete',
    'partly-complete': 'partly complete',
    cancelled: 'cancelled',
    failed: 'failed',
};

export function describeOutcome({ status, finishedJobCount, jobCount }: DataImportOutcome): string {
    const headline = `Data Import ${STATUS_LABELS[status]}`;
    if (status === 'complete') {
        return headline;
    }
    return `${headline}: ${finishedJobCount} of ${jobCount} Bulk ${jobCount === 1 ? 'Job' : 'Jobs'} finished`;
}

/** Row counts for the toast. Rows with no result are named, as they may be in the org. */
export function describeCounts(outcome: DataImportOutcome): string {
    const counts = [
        `${outcome.successCount.toLocaleString()} succeeded`,
        `${outcome.failureCount.toLocaleString()} failed`,
    ];
    if (outcome.unknownCount > 0) {
        counts.push(`${outcome.unknownCount.toLocaleString()} with no result`);
    }
    return counts.join(', ');
}

/** Whether any row needs the user's attention */
export function hasRowProblems(outcome: DataImportOutcome): boolean {
    return (
        outcome.status !== 'complete' ||
        outcome.failureCount > 0 ||
        outcome.unprocessedCount > 0 ||
        outcome.unknownCount > 0 ||
        outcome.problems.length > 0
    );
}
