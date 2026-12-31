// Bulk delete through the Tooling API

import type { BulkDeleteFailure, BulkDeleteResult } from '../types/salesforce';
import { API_VERSION } from './constants';
import type { ConnectionRun } from './connection-run';
import { salesforceRequest } from './salesforce-request';

// The most requests the Tooling API takes in one composite call
const BATCH_SIZE = 25;

interface CompositeRowResult {
    referenceId: string;
    httpStatusCode: number;
    body: { message?: string }[] | null;
}

async function deleteBatch(
    sobjectType: string,
    ids: string[],
    run: ConnectionRun
): Promise<BulkDeleteFailure[]> {
    const response = await salesforceRequest<{ compositeResponse?: CompositeRowResult[] }>(
        `/services/data/v${API_VERSION}/tooling/composite`,
        {
            run,
            method: 'POST',
            body: JSON.stringify({
                allOrNone: false,
                compositeRequest: ids.map((id, i) => ({
                    method: 'DELETE',
                    url: `/services/data/v${API_VERSION}/tooling/sobjects/${sobjectType}/${id}`,
                    referenceId: `delete_${i}`,
                })),
            }),
        }
    );
    const rowResults = new Map(
        (response.json?.compositeResponse ?? []).map(row => [row.referenceId, row])
    );

    return ids.flatMap((id, i) => {
        const row = rowResults.get(`delete_${i}`);
        if (!row) {
            return [{ id, message: 'Salesforce gave no result for it' }];
        }
        if (row.httpStatusCode >= 200 && row.httpStatusCode < 300) {
            return [];
        }
        return [{ id, message: row.body?.[0]?.message ?? `HTTP ${row.httpStatusCode}` }];
    });
}

/**
 * Delete records through the Tooling API, in batches. Salesforce can refuse some rows and
 * delete the others, so check `failures`.
 * A request that fails stops the work: its rows and the ones after it are in `failures`, so
 * that the count of the earlier batches isn't lost. Switching org rejects instead.
 */
export async function bulkDeleteTooling(
    sobjectType: string,
    ids: string[],
    run: ConnectionRun
): Promise<BulkDeleteResult> {
    const failures: BulkDeleteFailure[] = [];

    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        try {
            failures.push(...(await deleteBatch(sobjectType, ids.slice(i, i + BATCH_SIZE), run)));
        } catch (error) {
            run.assertActive();
            const { message } = error as Error;
            failures.push(...ids.slice(i).map(id => ({ id, message })));
            break;
        }
    }

    return { deletedCount: ids.length - failures.length, failures };
}
