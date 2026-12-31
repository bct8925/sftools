// Words for how a bulk delete ended

import type { BulkDeleteResult } from '../types/salesforce';

const MAX_LISTED_FAILURES = 10;

interface BulkDeleteReport {
    type: 'success' | 'error';
    summary: string;
    /** Which rows failed and why, or null when none did */
    failureDetails: string | null;
}

/**
 * Describe a bulk delete for the user
 * @param noun What was deleted, in the singular ("debug log")
 * @param nameRow Turns a record ID into a name the user knows
 */
export function buildBulkDeleteReport(
    { deletedCount, failures }: BulkDeleteResult,
    noun: string,
    nameRow: (id: string) => string = id => id
): BulkDeleteReport {
    const total = deletedCount + failures.length;
    const pluralize = (count: number) => `${noun}${count !== 1 ? 's' : ''}`;
    if (failures.length === 0) {
        return {
            type: 'success',
            summary: `Deleted ${deletedCount} ${pluralize(deletedCount)}`,
            failureDetails: null,
        };
    }

    const lines = failures
        .slice(0, MAX_LISTED_FAILURES)
        .map(({ id, message }) => `${nameRow(id)}: ${message}`);
    if (failures.length > MAX_LISTED_FAILURES) {
        lines.push(`and ${failures.length - MAX_LISTED_FAILURES} more`);
    }

    return {
        type: 'error',
        summary: `Deleted ${deletedCount} of ${total} ${pluralize(total)}. ${failures.length} failed.`,
        failureDetails: `Failed to delete ${failures.length} ${pluralize(failures.length)}:\n\n${lines.join('\n')}`,
    };
}
