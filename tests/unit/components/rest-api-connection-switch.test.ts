/**
 * Tests for src/components/rest-api/RestApiTab.tsx: a slow request stopped by an org switch
 *
 * Test IDs: RT-U-001 through RT-U-003
 * - RT-U-001: A stopped read leaves the newer response alone
 * - RT-U-002: A stopped write leaves the newer response alone and names the org to check
 * - RT-U-003: With no newer request, a stopped write shows its message as the response
 */

import { createElement, forwardRef, useImperativeHandle } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConnectionSwitchedError } from '../../../src/api/connection-run';
import { executeRestRequest } from '../../../src/api/salesforce';
import { RestApiTab } from '../../../src/components/rest-api/RestApiTab';
import { ToastProvider } from '../../../src/contexts/ToastContext';

const editors = vi.hoisted(() => ({ response: '' }));

vi.mock('../../../src/contexts/ConnectionContext', () => ({
    useConnection: () => ({ activeConnection: { id: 'conn-a' }, isAuthenticated: true }),
}));
vi.mock('../../../src/api/salesforce', () => ({ executeRestRequest: vi.fn() }));
vi.mock('../../../src/components/rest-api/RestApiHistory', () => ({
    RestApiHistory: forwardRef((_props, ref) => {
        useImperativeHandle(ref, () => ({ saveToHistory: async () => {} }));
        return null;
    }),
}));
// Monaco can't load in jsdom; the read-only editor is the response
vi.mock('../../../src/components/code-editor/CodeEditor', () => ({
    CodeEditor: forwardRef(({ readonly }: { readonly?: boolean }, ref) => {
        useImperativeHandle(ref, () => ({
            getValue: () => '{}',
            setValue: (text: string) => {
                if (readonly) editors.response = text;
            },
        }));
        return null;
    }),
}));

const NEW_RESPONSE = { success: true, status: 200, statusText: 'OK', data: { org: 'B' } };
const stoppedRead = new ConnectionSwitchedError('Stopped.', true);
const stoppedWrite = new ConnectionSwitchedError('Stopped. Check Production.', false);

describe('RestApiTab when an org switch stops a slow request', () => {
    let failSlowRequest: (error: Error) => void;

    beforeEach(async () => {
        editors.response = '';
        vi.stubGlobal('alert', vi.fn());
        vi.mocked(executeRestRequest)
            .mockReset()
            .mockImplementationOnce(
                () =>
                    new Promise((_resolve, reject) => {
                        failSlowRequest = reject;
                    })
            )
            .mockResolvedValueOnce(NEW_RESPONSE as never);
        render(createElement(ToastProvider, null, createElement(RestApiTab)));
        await send();
    });

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    async function send() {
        await act(async () => {
            fireEvent.click(screen.getByTestId('rest-send-btn'));
        });
    }

    it('RT-U-001: keeps the newer response when a read was stopped', async () => {
        // Setup
        await send();

        // Test
        await act(async () => failSlowRequest(stoppedRead));

        // Asserts
        expect(JSON.parse(editors.response)).toEqual({ org: 'B' });
        expect(alert).not.toHaveBeenCalled();
    });

    it('RT-U-002: keeps the newer response and says which org to check', async () => {
        // Setup
        await send();

        // Test
        await act(async () => failSlowRequest(stoppedWrite));

        // Asserts
        expect(JSON.parse(editors.response)).toEqual({ org: 'B' });
        expect(alert).toHaveBeenCalledWith('Stopped. Check Production.');
    });

    it('RT-U-003: shows the message as the response when nothing newer was sent', async () => {
        // Test
        await act(async () => failSlowRequest(stoppedWrite));

        // Asserts
        expect(editors.response).toBe('Error: Stopped. Check Production.');
        expect(alert).not.toHaveBeenCalled();
    });
});
