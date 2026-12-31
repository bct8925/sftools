/**
 * Tests for the Record Viewer when its Connection is lost (issue #201)
 *
 * Runs the real entry point, src/react/record.tsx, with only the network replaced.
 *
 * Test IDs: RV-U-001 through RV-U-006
 * - RV-U-001: A save goes to the org the record came from
 * - RV-U-002: After the Connection is removed elsewhere, Save is off and the page says why
 * - RV-U-003: An expired session shows the sign-in prompt
 * - RV-U-004: Another Connection is never used, even when its own isn't saved
 * - RV-U-005: A token refresh keeps the edits, and the save uses the new token
 * - RV-U-006: Saving works again when the same Connection comes back
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';

const production = createMockConnection({
    id: 'prod',
    instanceUrl: 'https://prod.my.salesforce.com',
    lastUsedAt: 1,
});
const sandbox = createMockConnection({
    id: 'sandbox',
    instanceUrl: 'https://sandbox.my.salesforce.com',
    lastUsedAt: 2,
});
const describeResult = {
    name: 'Account',
    label: 'Account',
    fields: [
        { name: 'Id', label: 'Id', type: 'id', updateable: false },
        { name: 'Name', label: 'Name', type: 'string', updateable: true, nameField: true },
    ],
};

let requests: { method: string; url: string; authorization?: string }[];
let isExpired: boolean;
let unmount: () => void;

function answer(url: string, method: string): Response {
    if (isExpired) return new Response('[{"message":"Session expired"}]', { status: 401 });
    if (method === 'PATCH') return new Response(null, { status: 204 });
    if (url.includes('/describe')) return new Response(JSON.stringify(describeResult));
    return new Response(JSON.stringify({ records: [{ Id: '001A', Name: 'Acme' }] }));
}

async function settle() {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 20));
    });
}

async function openRecordViewer() {
    vi.resetModules();
    document.body.innerHTML = '<div id="root"></div>';
    vi.doMock('react-dom/client', async importOriginal => {
        const actual = await importOriginal<typeof import('react-dom/client')>();
        return {
            ...actual,
            createRoot: (element: Element) => {
                const root = actual.createRoot(element);
                unmount = () => root.unmount();
                return root;
            },
        };
    });
    await act(async () => {
        await import('../../../src/react/record');
    });
    await settle();
}

/** What this window sees when another window saves the Connections */
async function changeConnections(connections: unknown[]) {
    await act(async () => {
        await chrome.storage.local.set({ connections });
    });
    await settle();
}

const getNameInput = () => document.querySelector<HTMLInputElement>('[data-field="Name"] input')!;

async function saveName(name: string) {
    fireEvent.change(getNameInput(), { target: { value: name } });
    fireEvent.click(document.querySelector('#saveBtn')!);
    await settle();
}

const getSaves = () => requests.filter(({ method }) => method === 'PATCH');

// The first import of the page takes seconds when the whole suite runs
describe('Record Viewer when its Connection is lost', { timeout: 30_000 }, () => {
    beforeEach(() => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        requests = [];
        isExpired = false;
        vi.stubGlobal('alert', vi.fn());
        vi.stubGlobal(
            'matchMedia',
            vi.fn(() => ({
                matches: false,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }))
        );
        vi.stubGlobal(
            'fetch',
            vi.fn(async (url: string, { method = 'GET', headers }: RequestInit = {}) => {
                const { Authorization: authorization } = headers as Record<string, string>;
                requests.push({ method, url, authorization });
                return answer(url, method);
            })
        );
        window.history.replaceState(
            null,
            '',
            '?objectType=Account&recordId=001A&connectionId=prod'
        );
        chrome._resetListeners();
        chrome._setStorageData({ connections: [production, sandbox] });
    });

    afterEach(async () => {
        await act(async () => unmount());
        cleanup();
        vi.doUnmock('react-dom/client');
        vi.unstubAllGlobals();
        window.history.replaceState(null, '', '/');
    });

    it('RV-U-001: saves to the org the record came from', async () => {
        // Setup
        await openRecordViewer();

        // Test
        await saveName('Changed');

        // Asserts
        expect(getSaves()).toEqual([
            expect.objectContaining({
                url: expect.stringContaining('https://prod.my.salesforce.com/'),
            }),
        ]);
    });

    it('RV-U-002: turns off Save and says why after its Connection is removed', async () => {
        // Setup
        await openRecordViewer();
        await changeConnections([sandbox]);

        // Test
        await saveName('Changed');

        // Asserts
        expect(getSaves()).toEqual([]);
        expect(screen.getByRole('alert').textContent).toContain('was removed');
        expect(getNameInput().value).toBe('Changed');
    });

    it('RV-U-003: shows the sign-in prompt when the session has expired', async () => {
        // Setup
        isExpired = true;

        // Test
        await openRecordViewer();

        // Asserts
        expect(screen.queryByText('Re-authorize')).not.toBeNull();
    });

    it('RV-U-004: never uses another Connection when its own is not saved', async () => {
        // Setup
        chrome._setStorageData({ connections: [sandbox] });

        // Test
        await openRecordViewer();
        await changeConnections([sandbox, { ...sandbox, id: 'other' }]);

        // Asserts
        expect(screen.getByText('Connection not found. Please re-authorize.')).toBeTruthy();
        expect(requests).toEqual([]);
    });

    it('RV-U-005: keeps edits and saves with the new token after a token refresh', async () => {
        // Setup
        await openRecordViewer();
        fireEvent.change(getNameInput(), { target: { value: 'Changed' } });
        requests = [];

        // Test
        await changeConnections([{ ...production, accessToken: 'refreshed' }, sandbox]);
        fireEvent.click(document.querySelector('#saveBtn')!);
        await settle();

        // Asserts
        expect(requests).toEqual([
            {
                method: 'PATCH',
                url: expect.stringContaining('https://prod.my.salesforce.com/'),
                authorization: 'Bearer refreshed',
            },
        ]);
    });

    it('RV-U-006: can save again when its Connection comes back', async () => {
        // Setup: an org that is logged out and in again in VS Code keeps its Connection ID
        await openRecordViewer();
        await changeConnections([sandbox]);
        await changeConnections([production, sandbox]);

        // Test
        await saveName('Changed');

        // Asserts
        expect(getSaves()).toHaveLength(1);
        expect(getSaves()[0].url).toContain('https://prod.my.salesforce.com/');
    });
});
