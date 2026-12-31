/**
 * Tests for src/components/data-import/DataImportTab.tsx: an import stopped by an org switch
 *
 * Test IDs: DI-U-001 through DI-U-002
 * - DI-U-001: A stopped import that ends late leaves a newer import running
 * - DI-U-002: Without a newer import, the page shows why the import stopped
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';
import { ToastProvider } from '../../../src/contexts/ToastContext';
import { useConnection } from '../../../src/contexts/ConnectionContext';
import { executeBulkIngest } from '../../../src/api/salesforce';
import { DataImportTab } from '../../../src/components/data-import/DataImportTab';

vi.mock('../../../src/contexts/ConnectionContext', () => ({ useConnection: vi.fn() }));
vi.mock('../../../src/api/salesforce', () => ({
    getGlobalDescribe: vi.fn(async () => ({ sobjects: [] })),
    getObjectDescribe: vi.fn(async () => ({
        fields: [{ name: 'Name', label: 'Name', type: 'string', createable: true }],
    })),
    executeBulkIngest: vi.fn(),
}));

// Stand-ins for the form: one click picks the object, one loads a CSV
vi.mock('../../../src/components/data-import/OperationSection', () => ({
    OperationSection: ({ onObjectChange }: { onObjectChange: (name: string) => void }) =>
        createElement('button', { onClick: () => onObjectChange('Account') }, 'Pick object'),
}));
vi.mock('../../../src/components/data-import/CsvUploadSection', () => ({
    CsvUploadSection: ({ onCsvLoaded }: { onCsvLoaded: (meta: unknown, raw: string) => void }) => {
        const meta = { fileName: 'a.csv', headers: ['Name'], rowCount: 1, previewRows: [] };
        return createElement(
            'button',
            { onClick: () => onCsvLoaded(meta, 'Name\nAcme') },
            'Load CSV'
        );
    },
}));

const orgA = createMockConnection({ id: 'conn-a' });
const orgB = createMockConnection({ id: 'conn-b' });
const STOPPED = 'Stopped because you switched org.';

describe('DataImportTab when an org switch stops an import', () => {
    let failImport: ((error: Error) => void)[];

    beforeEach(() => {
        failImport = [];
        vi.stubGlobal(
            'confirm',
            vi.fn(() => true)
        );
        vi.stubGlobal('alert', vi.fn());
        vi.mocked(executeBulkIngest).mockImplementation(
            () => new Promise((_resolve, reject) => failImport.push(reject))
        );
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    const page = () => createElement(ToastProvider, null, createElement(DataImportTab));

    async function click(name: string) {
        await act(async () => {
            fireEvent.click(screen.getByRole('button', { name }));
        });
    }

    async function startImport() {
        await click('Pick object');
        await click('Load CSV');
        await click('Insert');
    }

    /** Start an import on org A, then switch to org B */
    async function switchMidImport() {
        vi.mocked(useConnection).mockReturnValue({ activeConnection: orgA } as never);
        const view = render(page());
        await startImport();
        vi.mocked(useConnection).mockReturnValue({ activeConnection: orgB } as never);
        await act(async () => view.rerender(page()));
    }

    it('DI-U-001: keeps a newer import running, with its Cancel button', async () => {
        // Setup
        await switchMidImport();
        await startImport();
        expect(failImport).toHaveLength(2);

        // Test
        await act(async () => failImport[0](new Error(STOPPED)));

        // Asserts
        expect(screen.getByRole('button', { name: 'Cancel Insert' })).toBeTruthy();
        // Said in a dialog and a toast, not on the newer import's page
        expect(alert).toHaveBeenCalledWith(STOPPED);
        expect(screen.getAllByText(STOPPED)).toHaveLength(1);
    });

    it('DI-U-002: shows why the import stopped when no other has started', async () => {
        // Setup
        await switchMidImport();

        // Test
        await act(async () => failImport[0](new Error(STOPPED)));

        // Asserts: on the page as well as in the toast
        expect(screen.getAllByText(STOPPED)).toHaveLength(2);
    });
});
