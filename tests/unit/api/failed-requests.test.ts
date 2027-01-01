/**
 * Tests that a request Salesforce refused is never reported as done.
 * Only smartFetch is mocked, so these cover the API functions together with salesforceRequest.
 *
 * Test IDs: FR-U-001 through FR-U-011
 * - FR-U-001: updateRecord() - Rejects when the record doesn't exist
 * - FR-U-002: updateFormulaField() - Rejects when the field doesn't exist
 * - FR-U-003: getObjectDescribe() - Rejects on a 404 and caches nothing
 * - FR-U-004: deleteRecord() - Treats a record that is already gone as deleted
 * - FR-U-005: deleteRecord() - Rejects when Salesforce refuses the delete
 * - FR-U-006: Bulk deletes - Count only the rows Salesforce deleted, and name the others
 * - FR-U-007: Bulk deletes - Count a row with no result as failed
 * - FR-U-008: Bulk deletes - Keep the count of earlier batches when a later request fails
 * - FR-U-009: Bulk deletes - Reject when the user switched org
 * - FR-U-010: Bulk ingest - Rejects with Salesforce's message when the Bulk Job is gone
 * - FR-U-011: executeRestRequest() - Returns a 404 as it is
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { FetchOptions, FetchResponse } from '../../../src/api/fetch';
import { smartFetch } from '../../../src/api/fetch';
import { setActiveConnection } from '../../../src/auth/auth';
import {
    deleteDebugLogs,
    deleteInactiveFlowVersions,
    deleteRecord,
    executeRestRequest,
    getBulkIngestJobStatus,
    getBulkIngestSuccessResults,
    getObjectDescribe,
    updateFormulaField,
    updateRecord,
} from '../../../src/api/salesforce';
import { createMockConnection } from '../mocks/salesforce';

vi.mock('../../../src/api/fetch', () => ({ smartFetch: vi.fn() }));

const NOT_FOUND_BODY = [{ errorCode: 'NOT_FOUND', message: 'The requested resource is gone' }];

function buildResponse(status: number, body?: unknown): FetchResponse {
    return {
        success: status < 300,
        status,
        statusText: '',
        data: body === undefined ? '' : JSON.stringify(body),
    };
}

/** Answer a composite request, refusing the rows whose ID is in `refused` */
function answerComposite(options: FetchOptions, refused: Record<string, string> = {}) {
    const { compositeRequest } = JSON.parse(options.body!) as {
        compositeRequest: { url: string; referenceId: string }[];
    };
    const compositeResponse = compositeRequest.map(({ url, referenceId }) => {
        const message = refused[url.split('/').at(-1)!];
        return message
            ? { referenceId, httpStatusCode: 400, body: [{ errorCode: 'REFUSED', message }] }
            : { referenceId, httpStatusCode: 204, body: null };
    });
    return buildResponse(200, { compositeResponse });
}

describe('requests Salesforce refused', () => {
    beforeEach(() => {
        vi.mocked(smartFetch).mockReset();
        setActiveConnection(createMockConnection({ id: 'conn-a' }));
    });

    describe('not found', () => {
        beforeEach(() => {
            vi.mocked(smartFetch).mockResolvedValue(buildResponse(404, NOT_FOUND_BODY));
        });

        it('FR-U-001: updateRecord rejects', async () => {
            await expect(updateRecord('Account', '001abc', { Name: 'New' })).rejects.toThrow(
                'The requested resource is gone'
            );
        });

        it('FR-U-002: updateFormulaField rejects', async () => {
            await expect(updateFormulaField('Account', '00Nabc', '1 + 1', {})).rejects.toThrow(
                'The requested resource is gone'
            );
        });

        it('FR-U-003: getObjectDescribe rejects and caches nothing', async () => {
            // Test
            await expect(getObjectDescribe('Gone__c')).rejects.toThrow(
                'The requested resource is gone'
            );

            // Asserts
            expect(chrome._getStorageData()['describeCache_conn-a']).toBeUndefined();
        });

        it('FR-U-004: deleteRecord treats the record as deleted', async () => {
            await expect(deleteRecord('Account', '001abc')).resolves.toBeUndefined();
        });

        it('FR-U-010: a Bulk Job that is gone rejects with the message', async () => {
            await expect(getBulkIngestJobStatus('750abc')).rejects.toThrow(
                'The requested resource is gone'
            );
            await expect(getBulkIngestSuccessResults('750abc')).rejects.toThrow(
                'The requested resource is gone'
            );
        });

        it('FR-U-011: executeRestRequest returns the answer as it is', async () => {
            const result = await executeRestRequest('/services/data/nothing', 'GET');

            expect(result).toMatchObject({ success: false, status: 404, data: NOT_FOUND_BODY });
        });
    });

    it('FR-U-005: deleteRecord rejects when Salesforce refuses', async () => {
        vi.mocked(smartFetch).mockResolvedValue(
            buildResponse(400, [{ errorCode: 'DELETE_FAILED', message: 'Has open cases' }])
        );

        await expect(deleteRecord('Account', '001abc')).rejects.toThrow('Has open cases');
    });

    describe.each([
        ['deleteDebugLogs', deleteDebugLogs],
        ['deleteInactiveFlowVersions', deleteInactiveFlowVersions],
    ])('%s', (_name, deleteMany) => {
        const ids = Array.from({ length: 30 }, (_, i) => `id${i}`);

        it('FR-U-006: counts only deleted rows and names the others', async () => {
            // Setup
            vi.mocked(smartFetch).mockImplementation(async (_url, options) =>
                answerComposite(options!, { id3: 'In use', id27: 'No access' })
            );

            // Test
            const result = await deleteMany(ids);

            // Asserts
            expect(result).toEqual({
                deletedCount: 28,
                failures: [
                    { id: 'id3', message: 'In use' },
                    { id: 'id27', message: 'No access' },
                ],
            });
        });

        it('FR-U-007: counts a row with no result as failed', async () => {
            vi.mocked(smartFetch).mockResolvedValue(buildResponse(200, { compositeResponse: [] }));

            const result = await deleteMany(['id0']);

            expect(result.deletedCount).toBe(0);
            expect(result.failures).toEqual([{ id: 'id0', message: expect.any(String) }]);
        });

        it('FR-U-008: keeps the count of earlier batches when a request fails', async () => {
            // Setup
            vi.mocked(smartFetch)
                .mockImplementationOnce(async (_url, options) => answerComposite(options!))
                .mockResolvedValue(buildResponse(503, [{ message: 'Server unavailable' }]));

            // Test
            const result = await deleteMany([...ids, ...ids.map(id => `more-${id}`)]);

            // Asserts
            expect(result.deletedCount).toBe(25);
            expect(result.failures).toHaveLength(35);
            expect(result.failures[0]).toEqual({ id: 'id25', message: 'Server unavailable' });
            // It stops at the failed request
            expect(smartFetch).toHaveBeenCalledTimes(2);
        });

        it('FR-U-009: rejects when the user switched org', async () => {
            vi.mocked(smartFetch).mockImplementation(async (_url, options) => {
                setActiveConnection(createMockConnection({ id: 'conn-b' }));
                return answerComposite(options!);
            });

            await expect(deleteMany(ids)).rejects.toThrow('you switched org');
        });
    });
});
