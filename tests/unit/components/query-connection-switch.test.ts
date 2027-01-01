/**
 * Tests for Query results across a change of Active Connection (issue #178)
 *
 * Test IDs: QS-U-001 through QS-U-012
 * - QS-U-001: Switching with unsaved edits asks first; accepting switches
 * - QS-U-002: Cancelling keeps the Active Connection and the edits
 * - QS-U-003: Switching without edits does not ask
 * - QS-U-004: Re-selecting the Active Connection does not ask
 * - QS-U-005: Old rows can't be saved or deleted, and edits return on switching back
 * - QS-U-006: The same holds when the Connection is removed without the prompt
 * - QS-U-007: Save is refused even before the UI has caught up with the change
 * - QS-U-008: Running the same query on another Connection keeps the unsaved edits
 * - QS-U-009: Refreshing old results that hold edits asks before discarding them
 * - QS-U-010: Results of a query that was running during a switch can't be edited
 * - QS-U-011: Removing the Active Connection warns about unsaved edits
 * - QS-U-012: Both prompts go through the platform, since window.confirm fails in VS Code
 */

import { createElement, forwardRef, useImperativeHandle } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';
import { ConnectionProvider, useConnection } from '../../../src/contexts/ConnectionContext';
import { ToastProvider } from '../../../src/contexts/ToastContext';
import { ConnectionSelector } from '../../../src/react/ConnectionSelector';
import { QueryTab } from '../../../src/components/query/QueryTab';
import { ConnectionList } from '../../../src/components/settings/ConnectionList';
import { setActiveConnection as setRequestConnection } from '../../../src/auth/auth';
import * as salesforce from '../../../src/api/salesforce';
import { getPlatform } from '../../../src/platform';

vi.mock('../../../src/api/salesforce-request', () => ({
    salesforceRequest: vi.fn(() => Promise.resolve({})),
}));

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
            getValue: () => 'SELECT Id, Name FROM Account',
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

const production = createMockConnection({
    id: 'prod',
    label: 'Production',
    instanceUrl: 'https://prod.my.salesforce.com',
    lastUsedAt: 2,
});
const sandbox = createMockConnection({
    id: 'sandbox',
    label: 'Sandbox',
    instanceUrl: 'https://sandbox.my.salesforce.com',
    lastUsedAt: 1,
});

const queryResult = {
    records: [{ Id: '001A', Name: 'Acme' }],
    totalSize: 1,
    done: true,
    nextRecordsUrl: null,
    columnMetadata: ['Id', 'Name'].map(name => ({
        columnName: name,
        displayName: name,
        aggregate: false,
    })),
    entityName: 'Account',
};

let context: ReturnType<typeof useConnection>;
let confirmSpy: ReturnType<typeof vi.fn>;

function ContextProbe() {
    context = useConnection();
    return null;
}

async function settle() {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
    });
}

async function click(element: Element) {
    fireEvent.click(element);
    await settle();
}

const activeLabel = () => screen.getByTestId('connection-selector-btn').textContent!.trim();
const fieldInput = () => screen.getByTestId('query-field-input') as HTMLInputElement;
const button = (testId: string) => screen.getByTestId(testId) as HTMLButtonElement;

async function switchTo(label: string) {
    await click(screen.getByTestId('connection-selector-btn'));
    const options = screen.getByTestId('connection-dropdown').querySelectorAll('button');
    await click([...options].find(option => option.textContent === label)!);
}

async function runQuery() {
    await click(screen.getByTestId('query-execute-btn').querySelector('button')!);
}

/** Query one Account on Production with editing on and its row selected */
async function openEditableResults() {
    render(
        createElement(
            ConnectionProvider,
            null,
            createElement(
                ToastProvider,
                null,
                createElement(ContextProbe),
                createElement(ConnectionSelector),
                createElement(ConnectionList, { onEditConnection: () => {} }),
                createElement(QueryTab)
            )
        )
    );
    await settle();
    await runQuery();
    await click(screen.getByTestId('query-editing-checkbox'));
    await click(screen.getByTestId('query-row-checkbox'));
}

function editName(value: string) {
    fireEvent.change(fieldInput(), { target: { value } });
}

describe('Query results across a change of Active Connection', () => {
    beforeEach(() => {
        Element.prototype.scrollIntoView = vi.fn();
        confirmSpy = vi.fn(() => true);
        vi.stubGlobal('confirm', confirmSpy);
        vi.stubGlobal('alert', vi.fn());
        chrome._setStorageData({ connections: [production, sandbox] });
        setRequestConnection(null);
        vi.mocked(salesforce.executeQueryWithColumns).mockReset().mockResolvedValue(queryResult);
        vi.mocked(salesforce.getObjectDescribe)
            .mockReset()
            .mockResolvedValue({
                fields: [{ name: 'Name', type: 'string', updateable: true, calculated: false }],
            } as never);
        vi.mocked(salesforce.updateRecord).mockReset();
        vi.mocked(salesforce.deleteRecord).mockReset();
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('QS-U-001: asks before switching with unsaved edits and switches when accepted', async () => {
        await openEditableResults();
        editName('Changed');

        await switchTo('Sandbox');

        expect(confirmSpy).toHaveBeenCalledTimes(1);
        expect(confirmSpy.mock.calls[0][0]).toContain('unsaved changes in Query');
        expect(activeLabel()).toBe('Sandbox');
    });

    it('QS-U-002: keeps the Connection and the edits when cancelled', async () => {
        await openEditableResults();
        editName('Changed');
        confirmSpy.mockReturnValue(false);

        await switchTo('Sandbox');

        expect(activeLabel()).toBe('Production');
        expect(fieldInput().value).toBe('Changed');
        expect(fieldInput().disabled).toBe(false);
        expect(button('query-save-btn').disabled).toBe(false);
    });

    it('QS-U-003: does not ask when there are no unsaved edits', async () => {
        await openEditableResults();

        await switchTo('Sandbox');

        expect(confirmSpy).not.toHaveBeenCalled();
        expect(activeLabel()).toBe('Sandbox');
    });

    it('QS-U-004: does not ask when the Active Connection is picked again', async () => {
        await openEditableResults();
        editName('Changed');

        await switchTo('Production');

        expect(confirmSpy).not.toHaveBeenCalled();
    });

    it('QS-U-005: makes old rows read-only until their Connection is active again', async () => {
        await openEditableResults();
        editName('Changed');

        await switchTo('Sandbox');

        expect(screen.getByTestId('query-read-only-notice').textContent).toContain('Production');
        expect(fieldInput().value).toBe('Changed');
        expect(fieldInput().disabled).toBe(true);
        expect(screen.queryByTestId('query-row-checkbox')).toBeNull();
        expect(button('query-save-btn').disabled).toBe(true);
        expect(button('query-delete-btn').disabled).toBe(true);

        // Nothing on Sandbox can be lost, so switching back does not ask again
        confirmSpy.mockClear();
        await switchTo('Production');

        expect(confirmSpy).not.toHaveBeenCalled();
        expect(screen.queryByTestId('query-read-only-notice')).toBeNull();
        await click(button('query-save-btn'));
        expect(salesforce.updateRecord).toHaveBeenCalledWith('Account', '001A', {
            Name: 'Changed',
        });
    });

    it('QS-U-006: makes old rows read-only when the Connection is removed', async () => {
        await openEditableResults();
        editName('Changed');

        await act(() => context.removeConnection('prod'));
        await settle();

        expect(confirmSpy).not.toHaveBeenCalled();
        expect(activeLabel()).toBe('Pick a connection');
        expect(button('query-save-btn').disabled).toBe(true);
        expect(button('query-delete-btn').disabled).toBe(true);
    });

    it('QS-U-007: refuses Save and Delete before the UI has caught up', async () => {
        await openEditableResults();
        editName('Changed');
        // Requests now go to Sandbox, but nothing has re-rendered
        setRequestConnection(sandbox);

        await click(button('query-save-btn'));
        await click(button('query-delete-btn'));

        expect(salesforce.updateRecord).not.toHaveBeenCalled();
        expect(salesforce.deleteRecord).not.toHaveBeenCalled();
    });

    it('QS-U-008: keeps unsaved edits when the same query runs on another Connection', async () => {
        await openEditableResults();
        editName('Changed');
        await switchTo('Sandbox');

        await runQuery();

        expect(screen.getAllByTestId('query-tab-label')).toHaveLength(2);
        await click(screen.getAllByTestId('query-tab-label')[0]);
        expect(fieldInput().value).toBe('Changed');
    });

    it('QS-U-009: asks before a refresh discards edits from another Connection', async () => {
        await openEditableResults();
        editName('Changed');
        await switchTo('Sandbox');
        confirmSpy.mockReturnValue(false);

        await click(screen.getByTestId('query-tab-refresh'));

        expect(confirmSpy.mock.calls.at(-1)![0]).toContain('Production');
        expect(salesforce.executeQueryWithColumns).toHaveBeenCalledTimes(1);
        expect(fieldInput().value).toBe('Changed');
    });

    it('QS-U-010: does not allow editing results fetched while the Connection changed', async () => {
        await openEditableResults();
        vi.mocked(salesforce.executeQueryWithColumns).mockImplementationOnce(async () => {
            await context.setActiveConnection(sandbox);
            return queryResult;
        });

        await click(screen.getByTestId('query-tab-refresh'));

        expect(screen.getByTestId('query-read-only-notice')).toBeTruthy();
        expect(screen.queryByTestId('query-row-checkbox')).toBeNull();
    });

    it('QS-U-011: warns about unsaved edits when the Active Connection is removed', async () => {
        await openEditableResults();
        editName('Changed');
        confirmSpy.mockReturnValue(false);

        await click(screen.getAllByTitle('Delete')[0]);

        expect(confirmSpy).toHaveBeenCalledTimes(1);
        expect(confirmSpy.mock.calls[0][0]).toContain('unsaved changes in Query');
        expect(activeLabel()).toBe('Production');
    });

    it('QS-U-012: asks through the platform before a switch and a refresh', async () => {
        // A VS Code webview answers window.confirm with false and shows nothing
        confirmSpy.mockReturnValue(false);
        const ask = vi.spyOn(getPlatform(), 'confirm').mockResolvedValue(true);
        await openEditableResults();
        editName('Changed');

        await switchTo('Sandbox');
        await click(screen.getByTestId('query-tab-refresh'));

        expect(activeLabel()).toBe('Sandbox');
        expect(salesforce.executeQueryWithColumns).toHaveBeenCalledTimes(2);
        expect(ask).toHaveBeenCalledTimes(2);
        ask.mockRestore();
    });
});
