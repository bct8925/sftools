/**
 * Tests for losing the Active Connection without the user switching (issue #201)
 *
 * Test IDs: CR-U-001 through CR-U-012
 * - CR-U-001: A removal in another window disconnects and says so, with no sign-in prompt
 * - CR-U-002: An open sign-in prompt closes when its Connection is removed elsewhere
 * - CR-U-003: A removal in another window doesn't switch org over unsaved edits
 * - CR-U-004: Removing the last Connection clears its credentials
 * - CR-U-005: Deleting from the prompt doesn't switch org over unsaved edits
 * - CR-U-006: Deleting an expired Connection that isn't active keeps the active one
 * - CR-U-007: Later storage changes don't connect a disconnected page
 * - CR-U-008: The picker offers a single Connection while disconnected
 * - CR-U-009: Removing the Active Connection in this window doesn't pick another
 * - CR-U-010: The first Connection added is picked
 * - CR-U-011: Re-authorize signs in to the expired Connection
 * - CR-U-012: The page and its requests share one Active Connection
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';
import {
    getAccessToken,
    getActiveConnectionId,
    isAuthenticated,
    setActiveConnection,
    triggerAuthExpired,
} from '../../../src/auth/auth';
import { startAuthorizationWithLegacyOffer } from '../../../src/auth/start-authorization';
import { ConnectionProvider, useConnection } from '../../../src/contexts/ConnectionContext';
import { useUnsavedChanges } from '../../../src/hooks/useUnsavedChanges';
import { AuthExpirationHandler } from '../../../src/react/AuthExpirationHandler';
import { ConnectionRemovedHandler } from '../../../src/react/ConnectionRemovedHandler';
import { ConnectionSelector } from '../../../src/react/ConnectionSelector';

vi.mock('../../../src/api/salesforce-request', () => ({
    salesforceRequest: vi.fn(() => Promise.resolve({})),
}));
vi.mock('../../../src/auth/start-authorization', () => ({
    startAuthorizationWithLegacyOffer: vi.fn(() => Promise.resolve(true)),
}));

const production = createMockConnection({ id: 'prod', label: 'Production', lastUsedAt: 3 });
const sandbox = createMockConnection({ id: 'sandbox', label: 'Sandbox', lastUsedAt: 2 });
const scratch = createMockConnection({ id: 'scratch', label: 'Scratch', lastUsedAt: 1 });

let context: ReturnType<typeof useConnection>;

function ContextProbe() {
    context = useConnection();
    return null;
}

function EditedTool() {
    useUnsavedChanges('Query', true);
    return null;
}

async function settle() {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0));
    });
}

async function openPage({ hasEdits = false } = {}) {
    render(
        createElement(
            ConnectionProvider,
            null,
            createElement(ContextProbe),
            createElement(AuthExpirationHandler),
            createElement(ConnectionRemovedHandler),
            createElement(ConnectionSelector),
            hasEdits && createElement(EditedTool)
        )
    );
    await settle();
}

/** What this window sees when another window saves the Connections */
async function saveInOtherWindow(connections: unknown[]) {
    await chrome.storage.local.set({ connections });
    await settle();
}

const noticeText = () =>
    screen.queryByText('Connection Removed')?.closest('.modal-dialog')?.textContent;

async function clickIfShown(name: string) {
    const button = screen.queryByText(name);
    if (!button) return false;

    fireEvent.click(button);
    await settle();
    return true;
}

describe('Losing the Active Connection', () => {
    beforeEach(() => {
        vi.stubGlobal(
            'confirm',
            vi.fn(() => false)
        );
        vi.mocked(startAuthorizationWithLegacyOffer).mockClear();
        setActiveConnection(null);
        chrome._setStorageData({ connections: [production, sandbox, scratch] });
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('CR-U-001: disconnects, says why, and shows no sign-in prompt', async () => {
        // Setup
        await openPage();
        expect(getActiveConnectionId()).toBe('prod');

        // Test
        await saveInOtherWindow([sandbox, scratch]);

        // Asserts
        expect(getActiveConnectionId()).toBeNull();
        expect(context.activeConnection).toBeNull();
        expect(screen.queryByText('Authorization Lost')).toBeNull();
        expect(noticeText()).toContain('Production was removed. Pick a connection.');
    });

    it('CR-U-002: closes an open sign-in prompt when its Connection is removed', async () => {
        // Setup
        await openPage();
        await act(async () => triggerAuthExpired('prod'));
        expect(screen.queryByText('Authorization Lost')).not.toBeNull();

        // Test
        await saveInOtherWindow([sandbox]);
        const isClosed = screen.queryByText('Authorization Lost') === null;
        await saveInOtherWindow([sandbox, production]);

        // Asserts
        expect(isClosed).toBe(true);
        expect(screen.queryByText('Authorization Lost')).toBeNull();
    });

    it('CR-U-003: does not switch org over unsaved edits after a removal elsewhere', async () => {
        // Setup
        await openPage({ hasEdits: true });

        // Test
        await saveInOtherWindow([sandbox, scratch]);

        // Asserts
        expect(getActiveConnectionId()).toBeNull();
    });

    it('CR-U-004: clears the credentials when the last Connection is removed', async () => {
        // Setup
        chrome._setStorageData({ connections: [production] });
        await openPage();

        // Test
        await saveInOtherWindow([]);

        // Asserts
        expect(isAuthenticated()).toBe(false);
        expect(getAccessToken()).toBe('');
        expect(noticeText()).toContain('Add a connection in Settings.');
    });

    it('CR-U-005: does not switch org over unsaved edits after Delete in the prompt', async () => {
        // Setup
        await openPage({ hasEdits: true });
        await act(async () => triggerAuthExpired('prod'));
        await settle();

        // Test
        expect(await clickIfShown('Delete')).toBe(true);

        // Asserts
        expect(getActiveConnectionId()).toBeNull();
    });

    it('CR-U-006: keeps the Active Connection when another expired one is deleted', async () => {
        // Setup: a late 401 for Production arrives after the user moved to Scratch
        await openPage();
        await act(() => context.setActiveConnection(scratch));
        chrome._setStorageData({ connections: [production, sandbox, scratch] });
        await act(async () => triggerAuthExpired('prod'));
        await settle();

        // Test
        expect(await clickIfShown('Delete')).toBe(true);

        // Asserts
        expect(getActiveConnectionId()).toBe('scratch');
        expect(context.connections.map(({ id }) => id)).toEqual(['sandbox', 'scratch']);
    });

    it('CR-U-007: stays disconnected through later changes until the user picks', async () => {
        // Setup
        await openPage();
        await saveInOtherWindow([sandbox]);

        // Test
        await saveInOtherWindow([{ ...sandbox, accessToken: 'refreshed' }, scratch]);
        const idAfterChange = getActiveConnectionId();
        fireEvent.click(screen.getByTestId('connection-selector-btn'));
        await clickIfShown('Sandbox');

        // Asserts
        expect(idAfterChange).toBeNull();
        expect(getActiveConnectionId()).toBe('sandbox');
        expect(getAccessToken()).toBe('refreshed');
    });

    it('CR-U-008: offers a single remaining Connection in the picker', async () => {
        // Setup
        await openPage();
        await saveInOtherWindow([sandbox]);
        const label = screen.getByTestId('connection-selector-btn').textContent;

        // Test
        fireEvent.click(screen.getByTestId('connection-selector-btn'));
        await clickIfShown('Sandbox');

        // Asserts
        expect(label).toContain('Pick a connection');
        expect(getActiveConnectionId()).toBe('sandbox');
    });

    it('CR-U-009: stays disconnected, without a notice, after a removal in this window', async () => {
        // Setup
        await openPage();

        // Test
        await act(() => context.removeConnection('prod'));
        await settle();

        // Asserts
        expect(getActiveConnectionId()).toBeNull();
        expect(noticeText()).toBeUndefined();
    });

    it('CR-U-010: connects by itself when the first Connection is added', async () => {
        // Setup
        chrome._setStorageData({ connections: [] });
        await openPage();

        // Test
        await saveInOtherWindow([scratch]);

        // Asserts
        expect(getActiveConnectionId()).toBe('scratch');
    });

    it('CR-U-011: Re-authorize signs in to the expired Connection', async () => {
        // Setup
        await openPage();
        await act(async () => triggerAuthExpired('prod'));

        // Test
        await clickIfShown('Re-authorize');

        // Asserts
        expect(startAuthorizationWithLegacyOffer).toHaveBeenCalledWith(
            production.instanceUrl,
            production.clientId,
            'prod',
            'DPoP'
        );
        expect(screen.queryByText('Authorization Lost')).toBeNull();
    });

    it('CR-U-012: shows the Active Connection that requests use, wherever it was set', async () => {
        // Setup
        await openPage();

        // Test
        act(() => setActiveConnection(scratch));

        // Asserts
        expect(context.activeConnection).toBe(scratch);
        expect(getAccessToken()).toBe(scratch.accessToken);
    });
});
