/**
 * Tests for src/components/events/EventsTab.tsx: restoring the saved channel while things change
 *
 * Test IDs: ET-U-001 through ET-U-006
 * - ET-U-001: Channels are offered only once the saved one is known, so a pick is never undone
 * - ET-U-002: A late saved channel of the previous connection is not applied after a switch
 * - ET-U-003: Switching away and back ignores the first, late answer
 * - ET-U-004: Disconnecting clears the channel and keeps what was saved
 * - ET-U-005: Channels are still offered when the saved one can't be read
 * - ET-U-006: A connection with nothing saved doesn't keep the previous connection's channel
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getAllStreamingChannels } from '../../../src/api/salesforce';
import { EventsTab } from '../../../src/components/events/EventsTab';
import { ToastProvider } from '../../../src/contexts/ToastContext';
import { chromeMock } from '../mocks/chrome';

const ORDER = '/event/Order__e';
const INVOICE = '/event/Invoice__e';

const active = vi.hoisted(() => ({ id: null as string | null }));

vi.mock('../../../src/contexts/ConnectionContext', () => ({
    useConnection: () => ({
        activeConnection: active.id ? { id: active.id } : null,
        isAuthenticated: active.id !== null,
    }),
}));
vi.mock('../../../src/contexts/ProxyContext', () => ({
    useProxy: () => ({ isConnected: true }),
}));
vi.mock('../../../src/api/salesforce', () => ({ getAllStreamingChannels: vi.fn() }));
// Monaco can't load in jsdom
vi.mock('../../../src/components/code-editor/CodeEditor', () => ({ CodeEditor: () => null }));

const buildPlatformEvent = (name: string) => ({
    DeveloperName: name,
    QualifiedApiName: `${name}__e`,
    Label: name,
});

const buildTab = () => createElement(ToastProvider, null, createElement(EventsTab));

const getSelect = () => screen.getByTestId<HTMLSelectElement>('event-channel-select');

const getOptions = () => [...getSelect().options].map(option => option.value);

describe('EventsTab saved channel', () => {
    let rerender: (ui: ReturnType<typeof buildTab>) => void;

    beforeEach(() => {
        vi.mocked(getAllStreamingChannels).mockResolvedValue({
            platformEvents: [buildPlatformEvent('Order'), buildPlatformEvent('Invoice')],
            standardEvents: [],
            pushTopics: [],
            systemTopics: [],
        });
    });

    afterEach(() => {
        cleanup();
        vi.restoreAllMocks();
    });

    async function openTab(connectionId: string) {
        active.id = connectionId;
        await act(async () => {
            ({ rerender } = render(buildTab()));
        });
    }

    async function switchTo(connectionId: string | null) {
        active.id = connectionId;
        await act(async () => rerender(buildTab()));
    }

    /** Hold the next storage read, whichever it is, until the returned function is called */
    function holdNextRead(): (saved: Record<string, string>) => Promise<void> {
        let release: (saved: Record<string, string>) => void;
        vi.spyOn(chromeMock.storage.local, 'get').mockImplementationOnce(
            () => new Promise(resolve => (release = resolve))
        );
        return saved => act(async () => release(saved));
    }

    it('ET-U-001: offers channels only once the saved one is known', async () => {
        // Setup
        const releaseRead = holdNextRead();
        await openTab('conn-a');

        // Test
        const optionsBefore = getOptions();
        await releaseRead({ 'eventChannel_conn-a': ORDER });

        // Asserts
        expect(optionsBefore).toEqual(['']);
        expect(getOptions()).toContain(INVOICE);
        expect(getSelect().value).toBe(ORDER);

        fireEvent.change(getSelect(), { target: { value: '' } });
        await act(async () => {});
        expect(getSelect().value).toBe('');
    });

    it('ET-U-002: ignores a late saved channel of the previous connection', async () => {
        // Setup
        chromeMock._setStorageData({ 'eventChannel_conn-b': INVOICE });
        const releaseRead = holdNextRead();
        await openTab('conn-a');

        // Test
        await switchTo('conn-b');
        await releaseRead({ 'eventChannel_conn-a': ORDER });

        // Asserts
        expect(getSelect().value).toBe(INVOICE);
    });

    it('ET-U-003: ignores the first answer after switching away and back', async () => {
        // Setup
        chromeMock._setStorageData({ 'eventChannel_conn-a': INVOICE });
        const releaseRead = holdNextRead();
        await openTab('conn-a');

        // Test
        await switchTo('conn-b');
        await switchTo('conn-a');
        await releaseRead({ 'eventChannel_conn-a': ORDER });

        // Asserts
        expect(getSelect().value).toBe(INVOICE);
    });

    it('ET-U-004: clears the channel on disconnect and keeps what was saved', async () => {
        // Setup
        await openTab('conn-a');
        fireEvent.change(getSelect(), { target: { value: ORDER } });

        // Test
        await switchTo(null);

        // Asserts
        expect(getSelect().value).toBe('');
        expect(getOptions()).toEqual(['']);
        expect(chromeMock._getStorageData()).toEqual({ 'eventChannel_conn-a': ORDER });

        await switchTo('conn-a');
        expect(getSelect().value).toBe(ORDER);
    });

    it("ET-U-005: still offers channels when the saved one can't be read", async () => {
        // Setup
        vi.spyOn(console, 'error').mockImplementation(() => {});
        vi.spyOn(chromeMock.storage.local, 'get').mockImplementationOnce(() =>
            Promise.reject(new Error('storage failed'))
        );

        // Test
        await openTab('conn-a');

        // Asserts
        expect(getOptions()).toContain(ORDER);
        expect(getSelect().value).toBe('');
    });

    it("ET-U-006: doesn't keep the previous connection's channel", async () => {
        // Setup
        await openTab('conn-a');
        fireEvent.change(getSelect(), { target: { value: ORDER } });

        // Test
        await switchTo('conn-b');

        // Asserts: the same channel exists in both orgs, but nothing was picked in this one
        expect(getOptions()).toContain(ORDER);
        expect(getSelect().value).toBe('');
        expect(screen.getByTestId<HTMLButtonElement>('event-subscribe-btn').disabled).toBe(true);
    });
});
