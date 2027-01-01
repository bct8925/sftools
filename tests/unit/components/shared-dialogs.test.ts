/**
 * Tests that destructive actions ask through the platform, since a VS Code webview never
 * shows window.confirm, and that the answer counts only for the org it was asked about
 *
 * Test IDs: SD-U-001 through SD-U-003, each for flow versions and for trace flags
 * - SD-U-001: Deletes after a yes from the platform dialog
 * - SD-U-002: Deletes nothing after a no
 * - SD-U-003: Deletes nothing when the org changed while the question was open
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';
import * as salesforce from '../../../src/api/salesforce';
import { setActiveConnection } from '../../../src/auth/auth';
import { DebugLogsSettingsModal } from '../../../src/components/debug-logs/DebugLogsSettingsModal';
import { FlowCleanup } from '../../../src/components/utils-tools/FlowCleanup';
import { ToastProvider } from '../../../src/contexts/ToastContext';
import { getPlatform } from '../../../src/platform';

vi.mock('../../../src/contexts/ConnectionContext', () => ({
    useConnection: () => ({ activeConnection: { id: 'conn-a' }, isAuthenticated: true }),
}));
vi.mock('../../../src/api/salesforce', () => ({
    deleteAllTraceFlags: vi.fn(async () => ({ deletedCount: 1, failures: [] })),
    deleteInactiveFlowVersions: vi.fn(async () => ({ deletedCount: 1, failures: [] })),
    searchFlows: vi.fn(),
    searchUsers: vi.fn(),
    getFlowVersions: vi.fn(async () => [{ Id: '301', VersionNumber: 1, Status: 'Obsolete' }]),
}));
vi.mock('../../../src/components/utils-tools/SearchBox', () => ({
    SearchBox: ({ onSelect }: { onSelect: (item: unknown) => void }) =>
        createElement('button', { onClick: () => onSelect({ Id: '300' }) }, 'Pick'),
}));

async function click(element: Element) {
    await act(async () => {
        fireEvent.click(element);
    });
}

async function askToDeleteFlowVersions() {
    render(createElement(FlowCleanup));
    await click(screen.getByText('Pick'));
    await click(screen.getByTestId('flow-cleanup-delete-btn'));
}

async function askToDeleteTraceFlags() {
    const modal = createElement(DebugLogsSettingsModal, { onClose: () => {} });
    render(createElement(ToastProvider, null, modal));
    await click(screen.getByTestId('debug-logs-delete-flags-btn'));
}

describe.each([
    ['flow versions', askToDeleteFlowVersions, salesforce.deleteInactiveFlowVersions],
    ['trace flags', askToDeleteTraceFlags, salesforce.deleteAllTraceFlags],
])('deleting %s', (_name, askToDelete, deleteFn) => {
    let answer: (isConfirmed: boolean) => void;

    beforeEach(() => {
        vi.mocked(deleteFn).mockClear();
        setActiveConnection(createMockConnection({ id: 'conn-a' }));
        vi.spyOn(getPlatform(), 'confirm').mockImplementation(
            () =>
                new Promise(resolve => {
                    answer = resolve;
                })
        );
    });

    afterEach(() => {
        cleanup();
        vi.mocked(getPlatform().confirm).mockRestore();
    });

    it('SD-U-001: deletes after a yes', async () => {
        // Setup
        await askToDelete();
        expect(deleteFn).not.toHaveBeenCalled();

        // Test
        await act(async () => answer(true));

        // Asserts
        expect(deleteFn).toHaveBeenCalledTimes(1);
    });

    it('SD-U-002: deletes nothing after a no', async () => {
        // Setup
        await askToDelete();

        // Test
        await act(async () => answer(false));

        // Asserts
        expect(deleteFn).not.toHaveBeenCalled();
    });

    it('SD-U-003: deletes nothing when the org changed meanwhile', async () => {
        // Setup
        await askToDelete();
        setActiveConnection(createMockConnection({ id: 'conn-b' }));

        // Test
        await act(async () => answer(true));

        // Asserts
        expect(deleteFn).not.toHaveBeenCalled();
    });
});
