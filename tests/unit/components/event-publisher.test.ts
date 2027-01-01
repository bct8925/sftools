/**
 * Tests for src/components/events/EventPublisher.tsx
 *
 * Test IDs: EP-U-001 through EP-U-002
 * - EP-U-001: A publish stopped by an org switch tells the user which org to check
 * - EP-U-002: Any other failure shows a short error
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConnectionSwitchedError } from '../../../src/api/connection-run';
import { publishPlatformEvent } from '../../../src/api/salesforce';
import { EventPublisher } from '../../../src/components/events/EventPublisher';
import { ToastProvider } from '../../../src/contexts/ToastContext';

vi.mock('../../../src/api/salesforce', () => ({ publishPlatformEvent: vi.fn() }));
// Monaco can't load in jsdom; the publisher then sends an empty payload
vi.mock('../../../src/components/code-editor/CodeEditor', () => ({ CodeEditor: () => null }));
vi.mock('../../../src/components/events/ChannelSelector', () => ({
    ChannelSelector: ({ onChange }: { onChange: (channel: string) => void }) =>
        createElement('button', { onClick: () => onChange('Order__e') }, 'Pick event'),
}));

async function publishAndFail(error: Error) {
    vi.mocked(publishPlatformEvent).mockRejectedValueOnce(error);
    render(
        createElement(ToastProvider, null, createElement(EventPublisher, { platformEvents: [] }))
    );
    fireEvent.click(screen.getByText('Pick event'));
    await act(async () => {
        fireEvent.click(screen.getByTitle('Publish event'));
    });
}

describe('EventPublisher', () => {
    beforeEach(() => vi.stubGlobal('alert', vi.fn()));

    afterEach(() => {
        cleanup();
        vi.unstubAllGlobals();
    });

    it('EP-U-001: names the org to check when an org switch stopped the publish', async () => {
        // Test
        await publishAndFail(new ConnectionSwitchedError('Check Production.', false));

        // Asserts
        expect(screen.getByText('Check Production.')).toBeTruthy();
        // The toast closes by itself, so the message must also wait for the user
        expect(alert).toHaveBeenCalledWith('Check Production.');
    });

    it('EP-U-002: shows a short error for any other failure', async () => {
        // Test
        await publishAndFail(new Error('boom'));

        // Asserts
        expect(screen.getByText('Error')).toBeTruthy();
        expect(alert).not.toHaveBeenCalled();
    });
});
