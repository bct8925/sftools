/**
 * Tests for object describes, with only the network and storage mocked (issue #202)
 *
 * Test IDs: DC-U-001 through DC-U-015
 * - DC-U-001: A refresh reaches Query suggestions for the same FROM object
 * - DC-U-002: A refresh reaches Query suggestions when FROM is spelled in another case
 * - DC-U-003: A refresh of the object list reaches Query suggestions
 * - DC-U-004: Objects loaded at the same time all stay in the cache
 * - DC-U-005: Loads of the same object at the same time share one request
 * - DC-U-006: A saved formula makes the next load ask Salesforce again
 * - DC-U-007: A load that started before the save is not cached
 * - DC-U-008: A slow load does not replace a newer refresh
 * - DC-U-009: A refresh in another window is used here
 * - DC-U-010: Suggestions read storage once, not on every keystroke
 * - DC-U-011: Entries that are not describes are loaded again
 * - DC-U-012: Clearing the cache makes the next load ask Salesforce again
 * - DC-U-013: Removing the Connection leaves nothing to serve
 * - DC-U-014: A load for an org the user came back to does not join the stopped request
 * - DC-U-015: A FROM object that can't load is not asked for on every keystroke
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { smartFetch, type FetchResponse } from '../../../src/api/fetch';
import {
    clearDescribeCache,
    getGlobalDescribe,
    getObjectDescribe,
    updateFormulaField,
} from '../../../src/api/salesforce';
import {
    activateSOQLAutocomplete,
    clearState,
    getSoqlCompletions,
} from '../../../src/api/soql-autocomplete';
import { removeConnection, setActiveConnection } from '../../../src/auth/auth';
import { interleaveStorage } from '../mocks/interleaved-storage';
import { createMockConnection } from '../mocks/salesforce';

vi.mock('../../../src/api/fetch', () => ({ smartFetch: vi.fn() }));

const CACHE_KEY = 'describeCache_conn-a';
const orgA = createMockConnection({ id: 'conn-a', instanceUrl: 'https://a.my.salesforce.com' });
const orgB = createMockConnection({ id: 'conn-b', instanceUrl: 'https://b.my.salesforce.com' });

/** The org's objects, by name, with the names of their fields */
let org: Record<string, string[]>;

const describeOf = (name: string, fields: string[]) => ({
    name,
    fields: fields.map(field => ({ name: field, label: field, type: 'string' })),
});

const answer = (body: unknown, status = 200): FetchResponse => ({
    success: status < 300,
    status,
    data: JSON.stringify(body),
});

function answerFromOrg(url: string): FetchResponse {
    if (url.endsWith('/sobjects')) {
        return answer({
            sobjects: Object.keys(org).map(name => ({ name, label: name, queryable: true })),
        });
    }

    const asked = url.match(/\/sobjects\/(\w+)\/describe$/)?.[1].toLowerCase();
    if (!asked) return answer(null);

    const name = Object.keys(org).find(n => n.toLowerCase() === asked);
    return name
        ? answer(describeOf(name, org[name]))
        : answer([{ message: 'The requested resource does not exist' }], 404);
}

/** Hold the next request. The returned function answers it with what the org had when asked. */
function holdNextRequest(): () => void {
    let release = () => {};
    vi.mocked(smartFetch).mockImplementationOnce(url => {
        const response = answerFromOrg(url);
        return new Promise(resolve => {
            release = () => resolve(response);
        });
    });
    return () => release();
}

const requestsFor = (path: string) =>
    vi.mocked(smartFetch).mock.calls.filter(([url]) => url.endsWith(path)).length;

const fieldNames = async (objectType: string) =>
    (await getObjectDescribe(objectType)).fields.map(f => f.name);

const labelsAt = async (text: string, offset: number) =>
    (await getSoqlCompletions(text, offset)).map(s => s.label);

const suggestObjects = () => labelsAt('SELECT Id FROM ', 15);

/** Suggestions while the user types a field name in the SELECT list */
const suggestFields = (objectType: string, typed = 'N') =>
    labelsAt(`SELECT ${typed} FROM ${objectType}`, 7 + typed.length);

const storedObjects = () =>
    (chrome._getStorageData()[CACHE_KEY] as { objects: Record<string, unknown> }).objects;

describe('describe cache', () => {
    beforeEach(async () => {
        org = { Account: ['Site'], Contact: ['Email'], Case: ['Subject'] };
        vi.mocked(smartFetch).mockReset();
        vi.mocked(smartFetch).mockImplementation(async url => answerFromOrg(url));
        setActiveConnection(orgA);
        await clearDescribeCache();
        clearState();
        activateSOQLAutocomplete();
    });

    afterEach(() => vi.restoreAllMocks());

    describe('refresh', () => {
        it('DC-U-001: reaches Query suggestions for the same FROM object', async () => {
            // Setup
            expect(await suggestFields('Account')).not.toContain('New__c');
            org.Account.push('New__c');

            // Test
            await getObjectDescribe('Account', true);

            // Asserts
            expect(await suggestFields('Account')).toContain('New__c');
        });

        it('DC-U-002: reaches Query suggestions when FROM is spelled in another case', async () => {
            // Setup
            await getObjectDescribe('account');
            org.Account.push('New__c');

            // Test
            await getObjectDescribe('Account', true);

            // Asserts
            expect(await fieldNames('account')).toContain('New__c');
            expect(Object.keys(storedObjects())).toEqual(['Account']);
        });

        it('DC-U-003: of the object list reaches Query suggestions', async () => {
            // Setup
            expect(await suggestObjects()).not.toContain('New__c');
            org.New__c = ['Name'];

            // Test
            await getGlobalDescribe(true);

            // Asserts
            expect(await suggestObjects()).toContain('New__c');
        });

        it('DC-U-008: is not replaced by a slower load that started earlier', async () => {
            // Setup
            const answerOldLoad = holdNextRequest();
            const oldLoad = getObjectDescribe('Account');
            await vi.waitFor(() => expect(requestsFor('/Account/describe')).toBe(1));
            org.Account.push('New__c');
            await getObjectDescribe('Account', true);

            // Test
            answerOldLoad();
            await oldLoad;

            // Asserts
            expect(await fieldNames('Account')).toContain('New__c');
        });

        it('DC-U-009: in another window is used here', async () => {
            // Setup
            await suggestFields('Account');

            // Test
            await chrome.storage.local.set({
                [CACHE_KEY]: {
                    global: null,
                    objects: { Account: describeOf('Account', ['Site', 'New__c']) },
                },
            });

            // Asserts
            expect(await suggestFields('Account')).toContain('New__c');
            expect(requestsFor('/Account/describe')).toBe(1);
        });
    });

    describe('simultaneous loads', () => {
        it('DC-U-004: all stay in the cache', async () => {
            // Setup
            interleaveStorage();

            // Test
            await Promise.all(['Account', 'Contact', 'Case'].map(name => getObjectDescribe(name)));

            // Asserts
            expect(Object.keys(storedObjects()).sort()).toEqual(['Account', 'Case', 'Contact']);
        });

        it('DC-U-005: of the same object share one request', async () => {
            // Setup
            interleaveStorage();

            // Test
            await Promise.all([getObjectDescribe('Account'), getObjectDescribe('account')]);

            // Asserts
            expect(vi.mocked(smartFetch)).toHaveBeenCalledTimes(1);
        });

        it('DC-U-014: do not join a request the user stopped by switching org', async () => {
            // Setup
            const answerStopped = holdNextRequest();
            const stopped = getObjectDescribe('Account');
            await vi.waitFor(() => expect(requestsFor('/Account/describe')).toBe(1));
            setActiveConnection(orgB);
            setActiveConnection(orgA);

            // Test
            const load = fieldNames('Account');
            answerStopped();

            // Asserts
            await expect(stopped).rejects.toMatchObject({ isRead: true });
            expect(await load).toEqual(['Site']);
        });
    });

    describe('formula save', () => {
        it('DC-U-006: makes the next load ask Salesforce again', async () => {
            // Setup
            await getObjectDescribe('Account');

            // Test
            await updateFormulaField('Account', '00Nabc', '1 + 1', {});

            // Asserts
            await getObjectDescribe('Account');
            expect(requestsFor('/Account/describe')).toBe(2);
        });

        it('DC-U-007: keeps a load that started before it out of the cache', async () => {
            // Setup
            const answerOldLoad = holdNextRequest();
            const oldLoad = getObjectDescribe('Account');
            await vi.waitFor(() => expect(requestsFor('/Account/describe')).toBe(1));

            // Test
            await updateFormulaField('Account', '00Nabc', '1 + 1', {});
            answerOldLoad();
            await oldLoad;

            // Asserts
            await getObjectDescribe('Account');
            expect(requestsFor('/Account/describe')).toBe(2);
        });
    });

    it('DC-U-010: suggestions read storage once, not on every keystroke', async () => {
        // Setup
        await suggestFields('Account');
        await suggestFields('Account', 'Na');
        const read = vi.spyOn(chrome.storage.local, 'get');
        vi.mocked(smartFetch).mockClear();

        // Test
        const labels = await suggestFields('Account', 'Nam');

        // Asserts
        expect(labels).toContain('Site');
        expect(read).not.toHaveBeenCalled();
        expect(smartFetch).not.toHaveBeenCalled();
    });

    it('DC-U-011: loads entries that are not describes again', async () => {
        // Setup
        await chrome.storage.local.set({
            [CACHE_KEY]: { global: [{}], objects: { Account: [{ errorCode: 'NOT_FOUND' }] } },
        });

        // Test
        const [fields, objects] = await Promise.all([fieldNames('Account'), getGlobalDescribe()]);

        // Asserts
        expect(fields).toEqual(['Site']);
        expect(objects.sobjects).toHaveLength(3);
    });

    it('DC-U-012: clearing makes the next load ask Salesforce again', async () => {
        // Setup
        await suggestFields('Account');
        org.Account.push('New__c');

        // Test
        await clearDescribeCache();

        // Asserts
        expect(chrome._getStorageData()[CACHE_KEY]).toBeUndefined();
        expect(await suggestFields('Account')).toContain('New__c');
    });

    it('DC-U-013: removing the Connection leaves nothing to serve', async () => {
        // Setup
        await getObjectDescribe('Account');
        await getObjectDescribe('Account');

        // Test
        await removeConnection('conn-a');

        // Asserts
        expect(chrome._getStorageData()[CACHE_KEY]).toBeUndefined();
        await getObjectDescribe('Account');
        expect(requestsFor('/Account/describe')).toBe(2);
    });

    it('DC-U-015: a FROM object that fails is not asked for on every keystroke', async () => {
        // Setup
        vi.spyOn(console, 'error').mockImplementation(() => {});

        // Test
        await suggestFields('Gone__c');
        await suggestFields('Gone__c', 'Na');

        // Asserts
        expect(requestsFor('/Gone__c/describe')).toBe(1);
    });
});
