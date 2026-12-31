/**
 * Tests for saving edited rows in Query (issue #205)
 *
 * Test IDs: QSV-U-001 through QSV-U-006
 * - QSV-U-001: After a partial failure only the failed row is marked, and only it is sent again
 * - QSV-U-002: A full success leaves nothing marked
 * - QSV-U-003: A full failure leaves every row marked with its edit
 * - QSV-U-004: An edit made during a save stays marked, and the saved values don't
 * - QSV-U-005: Putting the original value back during a save counts as an edit
 * - QSV-U-006: Clearing changes during a save leaves the saved value unmarked
 */

import { createElement, forwardRef, useImperativeHandle } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';
import { ConnectionProvider } from '../../../src/contexts/ConnectionContext';
import { ToastProvider } from '../../../src/contexts/ToastContext';
import { QueryTab } from '../../../src/components/query/QueryTab';
import { setActiveConnection } from '../../../src/auth/auth';
import * as salesforce from '../../../src/api/salesforce';

vi.mock('../../../src/api/salesforce', () => ({
    executeQueryWithColumns: vi.fn(),
    fetchQueryMore: vi.fn(),
    getObjectDescribe: vi.fn(),
    executeBulkQueryExport: vi.fn(),
    updateRecord: vi.fn(),
    deleteRecord: vi.fn(),
}));

// Monaco can't run in jsdom
vi.mock('../../../src/components/query/QueryEditor', () => ({
    clearQueryAutocompleteState: vi.fn(),
    QueryEditor: forwardRef((_props, ref) => {
        useImperativeHandle(ref, () => ({
            getValue: () => 'SELECT Id, Name, Phone FROM Account',
            setValue: () => {},
        }));
        return null;
    }),
}));

vi.mock('../../../src/components/query/QueryHistory', () => ({
    QueryHistory: forwardRef((_props, ref) => {
        useImperativeHandle(ref, () => ({ saveToHistory: async () => {} }));
        return null;
    }),
}));

const FIELDS = ['Name', 'Phone'];

const queryResult = {
    records: [
        { Id: '001A', Name: 'Acme', Phone: '1' },
        { Id: '001B', Name: 'Globex', Phone: '2' },
    ],
    totalSize: 2,
    done: true,
    nextRecordsUrl: null,
    columnMetadata: ['Id', ...FIELDS].map(name => ({
        columnName: name,
        displayName: name,
        aggregate: false,
    })),
    entityName: 'Account',
};

async function settle() {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
    });
}

async function click(element: Element) {
    fireEvent.click(element);
    await settle();
}

function input(recordId: string, field: string) {
    const row = document.querySelector(`[data-record-id="${recordId}"]`)!;
    return row.querySelectorAll<HTMLInputElement>('[data-testid="query-field-input"]')[
        FIELDS.indexOf(field)
    ];
}

function edit(recordId: string, field: string, value: string) {
    fireEvent.change(input(recordId, field), { target: { value } });
}

const isMarked = (recordId: string, field: string) =>
    input(recordId, field).closest('td')!.dataset.modified === 'true';
const saveButton = () => screen.getByTestId('query-save-btn') as HTMLButtonElement;
const save = () => click(saveButton());

function rejectRow(failingId: string) {
    vi.mocked(salesforce.updateRecord).mockImplementation(async (_object, recordId) => {
        if (recordId === failingId) throw new Error('Rejected');
    });
}

/** Hold the next update open until the returned function is called */
function holdUpdate() {
    let finish!: () => void;
    vi.mocked(salesforce.updateRecord).mockImplementationOnce(
        () => new Promise<void>(resolve => (finish = resolve))
    );
    return async () => {
        finish();
        await settle();
    };
}

describe('Saving edited rows in Query', () => {
    beforeEach(async () => {
        Element.prototype.scrollIntoView = vi.fn();
        vi.stubGlobal('alert', vi.fn());
        chrome._setStorageData({ connections: [createMockConnection({ id: 'prod' })] });
        setActiveConnection(null);
        vi.mocked(salesforce.executeQueryWithColumns).mockReset().mockResolvedValue(queryResult);
        vi.mocked(salesforce.getObjectDescribe)
            .mockReset()
            .mockResolvedValue({
                fields: FIELDS.map(name => ({
                    name,
                    type: 'string',
                    updateable: true,
                    calculated: false,
                })),
            } as never);
        vi.mocked(salesforce.updateRecord).mockReset().mockResolvedValue(undefined);

        const tool = createElement(ToastProvider, null, createElement(QueryTab));
        render(createElement(ConnectionProvider, null, tool));
        await settle();
        await click(screen.getByTestId('query-execute-btn').querySelector('button')!);
        await click(screen.getByTestId('query-editing-checkbox'));
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('QSV-U-001: marks and resends only the failed row after a partial failure', async () => {
        // Setup
        rejectRow('001B');
        edit('001A', 'Name', 'Saved');
        edit('001B', 'Name', 'Bad');

        // Test
        await save();

        // Asserts
        expect(input('001A', 'Name').value).toBe('Saved');
        expect(isMarked('001A', 'Name')).toBe(false);
        expect(input('001B', 'Name').value).toBe('Bad');
        expect(isMarked('001B', 'Name')).toBe(true);
        expect(vi.mocked(alert).mock.calls[0][0]).toContain('Record 001B: Rejected');

        vi.mocked(salesforce.updateRecord).mockClear();
        await save();
        expect(vi.mocked(salesforce.updateRecord).mock.calls).toEqual([
            ['Account', '001B', { Name: 'Bad' }],
        ]);
    });

    it('QSV-U-002: marks nothing after every row saves', async () => {
        // Setup
        edit('001A', 'Name', 'First');
        edit('001B', 'Name', 'Second');

        // Test
        await save();

        // Asserts
        expect(input('001A', 'Name').value).toBe('First');
        expect(input('001B', 'Name').value).toBe('Second');
        expect(isMarked('001A', 'Name')).toBe(false);
        expect(isMarked('001B', 'Name')).toBe(false);
        expect(saveButton().disabled).toBe(true);
    });

    it('QSV-U-003: keeps every row marked when all of them fail', async () => {
        // Setup
        vi.mocked(salesforce.updateRecord).mockRejectedValue(new Error('Rejected'));
        edit('001A', 'Name', 'First');
        edit('001B', 'Name', 'Second');

        // Test
        await save();

        // Asserts
        expect(input('001A', 'Name').value).toBe('First');
        expect(input('001B', 'Name').value).toBe('Second');
        expect(isMarked('001A', 'Name')).toBe(true);
        expect(isMarked('001B', 'Name')).toBe(true);
    });

    it('QSV-U-004: keeps edits made while the save is running', async () => {
        // Setup
        const finishUpdate = holdUpdate();
        edit('001A', 'Name', 'Sent');
        edit('001A', 'Phone', '10');
        await save();

        // Test
        edit('001A', 'Name', 'Newer');
        edit('001B', 'Phone', '20');
        await finishUpdate();

        // Asserts
        expect(input('001A', 'Name').value).toBe('Newer');
        expect(isMarked('001A', 'Name')).toBe(true);
        expect(input('001A', 'Phone').value).toBe('10');
        expect(isMarked('001A', 'Phone')).toBe(false);
        expect(input('001B', 'Phone').value).toBe('20');
        expect(isMarked('001B', 'Phone')).toBe(true);
    });

    it('QSV-U-005: keeps the original value when it is put back during the save', async () => {
        // Setup
        const finishUpdate = holdUpdate();
        edit('001A', 'Name', 'Sent');
        await save();

        // Test
        edit('001A', 'Name', 'Acme');
        await finishUpdate();

        // Asserts
        expect(input('001A', 'Name').value).toBe('Acme');
        expect(isMarked('001A', 'Name')).toBe(true);
        await save();
        expect(salesforce.updateRecord).toHaveBeenLastCalledWith('Account', '001A', {
            Name: 'Acme',
        });
    });

    it('QSV-U-006: shows the saved value when changes are cleared during the save', async () => {
        // Setup
        const finishUpdate = holdUpdate();
        edit('001A', 'Name', 'Sent');
        await save();

        // Test
        await click(screen.getByTestId('query-clear-btn'));
        await finishUpdate();

        // Asserts
        expect(input('001A', 'Name').value).toBe('Sent');
        expect(isMarked('001A', 'Name')).toBe(false);
    });
});
