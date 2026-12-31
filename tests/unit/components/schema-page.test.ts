/**
 * Tests for src/components/schema/SchemaPage.tsx: switching org while it loads (issue #177)
 *
 * Test IDs: SP-U-001 through SP-U-002
 * - SP-U-001: The old org's stopped load leaves no error over the new org's cached list
 * - SP-U-002: The old org's stopped load does not end the new org's loading state
 */

import { createElement } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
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

    afterEach(cleanup);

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
