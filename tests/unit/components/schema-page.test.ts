/**
 * Tests for src/components/schema/SchemaPage.tsx: switching org while it loads (issue #177)
 * and saving a formula (issue #202)
 *
 * Test IDs: SP-U-001 through SP-U-003
 * - SP-U-001: The old org's stopped load leaves no error over the new org's cached list
 * - SP-U-002: The old org's stopped load does not end the new org's loading state
 * - SP-U-003: After a formula is saved, the fields come from Salesforce, not the old copy
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createMockConnection } from '../mocks/salesforce';
import { smartFetch, type FetchResponse } from '../../../src/api/fetch';
import { setActiveConnection } from '../../../src/auth/auth';
import { SchemaPage } from '../../../src/components/schema/SchemaPage';

vi.mock('../../../src/api/fetch', () => ({ smartFetch: vi.fn() }));
// Monaco can't load in jsdom, and no formula is edited here
vi.mock('../../../src/components/code-editor/CodeEditor', () => ({ CodeEditor: () => null }));

const orgA = createMockConnection({ id: 'conn-a', instanceUrl: 'https://a.my.salesforce.com' });
const orgB = createMockConnection({ id: 'conn-b', instanceUrl: 'https://b.my.salesforce.com' });

const describeOf = (name: string) => ({
    sobjects: [{ name, label: name, queryable: true, keyPrefix: '001' }],
});

describe('SchemaPage when the user switches org mid-load', () => {
    let answers: ((response: FetchResponse) => void)[];

    beforeEach(() => {
        answers = [];
        vi.mocked(smartFetch).mockImplementation(
            () => new Promise(resolve => answers.push(resolve))
        );
        setActiveConnection(orgA);
    });

    afterEach(async () => {
        cleanup();
        // Resetting the storage mock sends no change event, and the describe cache needs one
        await chrome.storage.local.remove(['describeCache_conn-a', 'describeCache_conn-b']);
    });

    const pageFor = (connection: typeof orgA) =>
        createElement(SchemaPage, {
            connectionId: connection.id,
            instanceUrl: connection.instanceUrl,
        });

    async function switchToOrgB(page: ReturnType<typeof render>) {
        await act(async () => {
            setActiveConnection(orgB);
            page.rerender(pageFor(orgB));
        });
    }

    async function answerOrgA() {
        await act(async () => {
            answers[0]({
                success: true,
                status: 200,
                data: JSON.stringify(describeOf('OldOrgThing__c')),
            });
        });
    }

    it('SP-U-001: shows the cached list of the new org and no error', async () => {
        // Setup
        await chrome.storage.local.set({
            'describeCache_conn-b': { global: describeOf('NewOrgThing__c'), objects: {} },
        });
        const page = render(pageFor(orgA));
        await act(async () => {});
        await switchToOrgB(page);

        // Test
        await answerOrgA();

        // Asserts
        expect(screen.queryByText(/switched org/)).toBeNull();
        expect(screen.getAllByText('NewOrgThing__c').length).toBeGreaterThan(0);
        expect(screen.queryByText('OldOrgThing__c')).toBeNull();
    });

    it('SP-U-002: keeps loading until the new org answers', async () => {
        // Setup
        const page = render(pageFor(orgA));
        await act(async () => {});
        await switchToOrgB(page);

        // Test
        await answerOrgA();

        // Asserts
        expect(screen.queryByText(/switched org/)).toBeNull();
        expect(screen.getByText(/Loading/)).toBeTruthy();
    });
});

describe('SchemaPage when a formula is saved', () => {
    afterEach(() => {
        cleanup();
        vi.useRealTimers();
    });

    it('SP-U-003: shows the fields Salesforce has after the save', async () => {
        // Setup
        Element.prototype.scrollIntoView = vi.fn(); // jsdom has none
        let label = 'Old label';
        vi.mocked(smartFetch).mockImplementation(async url => {
            const field = {
                name: 'Total__c',
                label,
                type: 'double',
                calculated: true,
                calculatedFormula: '1',
                referenceTo: [],
            };
            const body = url.endsWith('/describe')
                ? { name: 'Account', fields: [field] }
                : url.includes('/tooling/query')
                  ? { records: [{ Id: '00N1', FullName: 'x', Metadata: { formula: '1' } }] }
                  : describeOf('Account');
            return { success: true, status: 200, data: JSON.stringify(body) };
        });
        setActiveConnection(orgA);
        render(createElement(SchemaPage, { connectionId: orgA.id, instanceUrl: orgA.instanceUrl }));
        fireEvent.click((await screen.findAllByText('Account'))[0]);
        await screen.findByText('Old label');
        fireEvent.click(screen.getByText('Edit'));
        await vi.waitFor(() =>
            expect((screen.getByText('Save') as HTMLButtonElement).disabled).toBe(false)
        );

        // Test
        label = 'New label';
        vi.useFakeTimers();
        fireEvent.click(screen.getByText('Save'));
        await act(async () => vi.advanceTimersByTimeAsync(2000));

        // Asserts
        expect(screen.queryByText('Old label')).toBeNull();
        expect(screen.getByText('New label')).toBeTruthy();
    });
});
