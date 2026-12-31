/**
 * Tests for src/lib/bulk-delete-report.ts
 *
 * Test IDs: BDR-U-001 through BDR-U-003
 * - BDR-U-001: buildBulkDeleteReport() - Gives the count when every row was deleted
 * - BDR-U-002: buildBulkDeleteReport() - Gives the real count and names the failed rows
 * - BDR-U-003: buildBulkDeleteReport() - Lists at most 10 failed rows
 */

import { describe, it, expect } from 'vitest';
import { buildBulkDeleteReport } from '../../../src/lib/bulk-delete-report';

describe('buildBulkDeleteReport', () => {
    it.each([
        [0, 'Deleted 0 logs'],
        [1, 'Deleted 1 log'],
        [2, 'Deleted 2 logs'],
    ])('BDR-U-001: gives the count when all %i rows were deleted', (deletedCount, summary) => {
        expect(buildBulkDeleteReport({ deletedCount, failures: [] }, 'log')).toEqual({
            type: 'success',
            summary,
            failureDetails: null,
        });
    });

    it('BDR-U-002: gives the real count and names the failed rows', () => {
        const report = buildBulkDeleteReport(
            { deletedCount: 2, failures: [{ id: '301', message: 'In use' }] },
            'version',
            id => `Version ${id}`
        );

        expect(report).toEqual({
            type: 'error',
            summary: 'Deleted 2 of 3 versions. 1 failed.',
            failureDetails: 'Failed to delete 1 version:\n\nVersion 301: In use',
        });
    });

    it('BDR-U-003: lists at most 10 failed rows', () => {
        // Setup
        const failures = Array.from({ length: 12 }, (_, i) => ({ id: `id${i}`, message: 'No' }));

        // Test
        const { failureDetails } = buildBulkDeleteReport({ deletedCount: 0, failures }, 'log');

        // Asserts
        expect(failureDetails).toContain('id9: No\nand 2 more');
        expect(failureDetails).not.toContain('id10');
    });
});
