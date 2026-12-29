/**
 * Tests for src/components/record/RecordPage.tsx: the requests made when the page opens
 *
 * Test IDs: RP-U-001 through RP-U-002
 * - RP-U-001: First request waits for the proxy status and goes through proxyFetch when connected
 * - RP-U-002: First request waits for the proxy status and goes through extensionFetch when disconnected
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';

const DESCRIBE_URL = expect.stringContaining('/sobjects/Account/describe');

interface Message {
    type: string;
    url?: string;
}

describe('RecordPage requests on open', () => {
    const originalRuntimeId = chrome.runtime.id;
    let answerProxyInfo: (info: { success: boolean; connected: boolean }) => void;
    let sendMessage: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.useFakeTimers();
        // Reset modules so the proxy routing state starts fresh
        vi.resetModules();
        vi.stubGlobal(
            'matchMedia',
            vi.fn(() => ({
                matches: false,
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }))
        );

        const proxyInfo = new Promise(resolve => {
            answerProxyInfo = resolve;
        });
        sendMessage = vi.fn((message: Message) =>
            message.type === 'getProxyInfo'
                ? proxyInfo
                : Promise.resolve({ success: true, status: 200, data: '{"fields":[]}' })
        );
        chrome.runtime.sendMessage.mockImplementation(sendMessage);
        // The mock default ID makes smartFetch use directFetch
        (chrome.runtime as { id: string }).id = 'real-extension-id';
        chrome._setStorageData({ connections: [createMockConnection({ id: 'test-conn' })] });
        window.history.replaceState(
            null,
            '',
            '?objectType=Account&recordId=001000000000001&connectionId=test-conn'
        );
    });

    afterEach(() => {
        cleanup();
        window.history.replaceState(null, '', window.location.pathname);
        (chrome.runtime as { id: string }).id = originalRuntimeId;
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    /** Render the page as src/react/record.tsx does and let the connection load */
    async function openPage() {
        const { AppProviders } = await import('../../../src/react/AppProviders');
        const { RecordPage } = await import('../../../src/components/record/RecordPage');
        render(createElement(AppProviders, null, createElement(RecordPage)));
        await settle();
    }

    async function settle() {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
    }

    function getRequests() {
        return sendMessage.mock.calls
            .map(([message]) => message as Message)
            .filter(({ type }) => type === 'fetch' || type === 'proxyFetch');
    }

    it.each([
        ['RP-U-001', 'proxyFetch', true],
        ['RP-U-002', 'fetch', false],
    ])('%s: go out as %s when connected is %s', async (_id, route, connected) => {
        // Test
        await openPage();
        const beforeStatus = getRequests();
        answerProxyInfo({ success: true, connected });
        await settle();

        // Asserts
        expect(beforeStatus).toEqual([]);
        expect(getRequests()).toContainEqual(
            expect.objectContaining({ type: route, url: DESCRIBE_URL })
        );
        expect(getRequests().every(({ type }) => type === route)).toBe(true);
    });
});
