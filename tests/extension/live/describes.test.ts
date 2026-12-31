/**
 * Live extension tests: object describes stay right for each org (SFTOOLS_LIVE=1, issue #202)
 *
 * Test IDs: X-L-030 .. X-L-033
 * - X-L-030: A field added in the org is suggested in Query after a refresh in Schema
 * - X-L-031: A refresh in one window reaches Query suggestions in another
 * - X-L-032: Each org keeps its own suggestions across a refresh and org switches
 * - X-L-033: Objects described at the same time all stay in the cache
 *
 * Read-only. Needs both orgs. The "added" field is faked: a route adds it to Salesforce's real
 * describe of Account in the primary org. Everything else comes from the orgs.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Page, Response } from 'playwright';
import {
    getExtensionContext,
    createPageObjects,
    extensionUrl,
    openApp,
    openRecord,
} from '../test-utils';
import type { LiveOrg } from '../live-org';
import { getStorage, setStorage } from './live-utils';

const ADDED_FIELD = 'SftoolsLiveAdded__c';

interface Field {
    name: string;
    referenceTo: string[];
}

async function getFields(org: LiveOrg, objectType: string): Promise<Field[]> {
    const url = `${org.instanceUrl}/services/data/v62.0/sobjects/${objectType}/describe`;
    const response = await fetch(url, { headers: { Authorization: `Bearer ${org.accessToken}` } });
    expect(response.ok).toBe(true);
    return ((await response.json()) as { fields: Field[] }).fields;
}

/** A custom Account field that the other org doesn't have */
async function findOwnField(org: LiveOrg, other: LiveOrg): Promise<string> {
    const [own, others] = await Promise.all([
        getFields(org, 'Account'),
        getFields(other, 'Account'),
    ]);
    const otherNames = new Set(others.map(f => f.name));
    const field = own.find(f => f.name.endsWith('__c') && !otherNames.has(f.name));
    expect(field, `${org.label} needs a custom Account field of its own`).toBeDefined();
    return field!.name;
}

/** From now on, the org's describe of Account has one more field */
async function addFieldToAccount(org: LiveOrg): Promise<void> {
    const { context } = getExtensionContext();
    await context.route(
        url => url.href.startsWith(org.instanceUrl) && url.pathname.endsWith('/Account/describe'),
        async route => {
            const response = await route.fetch();
            const describe = await response.json();
            const template = describe.fields.find((f: Field) => f.name === 'Name');
            describe.fields.push({ ...template, name: ADDED_FIELD, label: ADDED_FIELD });
            await route.fulfill({ response, json: describe });
        }
    );
}

async function refreshAccount(page: Page): Promise<void> {
    const { schemaPage } = createPageObjects(page);
    await schemaPage.navigateTo();
    await schemaPage.waitForLoad();
    await schemaPage.filterObjects('Account');
    await schemaPage.selectObject('Account');
    await page.locator('[data-testid="schema-refresh-fields"]').click();
    await expect
        .poll(() => schemaPage.getVisibleFieldNames(), { timeout: 20000 })
        .toContain(ADDED_FIELD);
}

/** Type most of a field's name in the SELECT list and say whether the editor suggests it */
async function isSuggested(page: Page, field: string): Promise<boolean> {
    const { queryTab } = createPageObjects(page);
    await queryTab.navigateTo();
    await queryTab.monaco.waitForReady();
    const typed = field.slice(0, -2);
    await queryTab.setQuery(`SELECT ${typed} FROM Account`);
    await page.evaluate(
        column => {
            const { editor } = document.querySelector('[data-testid="query-editor"]') as any;
            editor.focus();
            editor.setPosition({ lineNumber: 1, column });
            editor.trigger('test', 'hideSuggestWidget', {});
            editor.trigger('test', 'editor.action.triggerSuggest', {});
        },
        `SELECT ${typed}`.length + 1
    );

    const widget = page.locator('.suggest-widget.visible');
    const rows = widget.locator('.monaco-list-row .label-name');
    // The widget says "Loading..." until the describe is there, then lists rows or says there are none
    await expect
        .poll(
            async () => (await rows.count()) > 0 || /No suggestions/.test(await widget.innerText()),
            { timeout: 20000 }
        )
        .toBe(true);
    const labels = await rows.allInnerTexts();
    await page.keyboard.press('Escape');
    return labels.includes(field);
}

describe('Extension live mode: describes (X-L-030..033)', () => {
    let primary: LiveOrg;
    let second: LiveOrg;
    let connections: unknown;
    let cacheKeys: string[];

    beforeEach(async ({ skip }) => {
        const { liveOrgs, salesforce } = getExtensionContext();
        if (!liveOrgs?.second) skip('Second org not logged in (SFTOOLS_LIVE_ORG_2)');
        primary = liveOrgs!.primary;
        second = liveOrgs!.second!;
        connections = await getStorage('connections');
        cacheKeys = [salesforce.getConnectionId(), `live-${second.alias}`].map(
            id => `describeCache_${id}`
        );
    });

    afterEach(async () => {
        const { serviceWorker } = getExtensionContext();
        await setStorage({ connections });
        await serviceWorker.evaluate(keys => chrome.storage.local.remove(keys), cacheKeys);
    });

    it('X-L-030: suggests a new field after a refresh in Schema', async () => {
        // Setup
        const { page } = getExtensionContext();
        const ownField = await findOwnField(primary, second);
        await openApp();
        expect(await isSuggested(page, ownField)).toBe(true);
        expect(await isSuggested(page, ADDED_FIELD)).toBe(false);
        await addFieldToAccount(primary);

        // Test
        await refreshAccount(page);

        // Asserts
        expect(await isSuggested(page, ADDED_FIELD)).toBe(true);
        expect(await isSuggested(page, ownField)).toBe(true);
    });

    it('X-L-031: suggests a new field after a refresh in another window', async () => {
        // Setup
        const { page, context } = getExtensionContext();
        await openApp();
        expect(await isSuggested(page, ADDED_FIELD)).toBe(false);
        await addFieldToAccount(primary);
        const otherWindow = await context.newPage();

        // Test
        try {
            await otherWindow.goto(extensionUrl('dist/pages/app/app.html'));
            await otherWindow.waitForSelector('[data-testid="home-screen"]');
            await refreshAccount(otherWindow);
        } finally {
            await otherWindow.close();
        }

        // Asserts
        await page.bringToFront();
        expect(await isSuggested(page, ADDED_FIELD)).toBe(true);
    });

    it('X-L-032: keeps the suggestions of two orgs apart', async () => {
        // Setup
        const { page } = getExtensionContext();
        const { queryTab } = createPageObjects(page);
        const [primaryField, secondField] = await Promise.all([
            findOwnField(primary, second),
            findOwnField(second, primary),
        ]);
        await openApp();
        expect(await isSuggested(page, primaryField)).toBe(true);
        await addFieldToAccount(primary);
        await refreshAccount(page);

        // Test
        await queryTab.switchConnection(second.label);

        // Asserts
        expect(await isSuggested(page, secondField)).toBe(true);
        expect(await isSuggested(page, primaryField)).toBe(false);
        expect(await isSuggested(page, ADDED_FIELD)).toBe(false);

        await queryTab.switchConnection(primary.label);
        expect(await isSuggested(page, primaryField)).toBe(true);
        expect(await isSuggested(page, ADDED_FIELD)).toBe(true);
        expect(await isSuggested(page, secondField)).toBe(false);
    });

    it('X-L-033: caches every object the Record Viewer describes at once', async () => {
        // Setup: a User points at many objects, and the viewer describes them all together
        const { page, context, salesforce } = getExtensionContext();
        const [user] = await salesforce.query<{ Id: string }>(
            "SELECT Id FROM User WHERE IsActive = true AND UserType = 'Standard' LIMIT 1"
        );
        const described = new Set<string>();
        const onResponse = (response: Response) => {
            const objectType = response.url().match(/\/sobjects\/(\w+)\/describe$/)?.[1];
            if (objectType && response.ok()) described.add(objectType);
        };
        context.on('response', onResponse);

        // Test
        try {
            await openRecord('User', user.Id);
            await page.waitForSelector('[data-field="Username"]', { timeout: 60000 });
        } finally {
            context.off('response', onResponse);
        }

        // Asserts
        expect(described.size).toBeGreaterThan(3);
        const cache = await getStorage<{ objects: Record<string, unknown> }>(cacheKeys[0]);
        expect(Object.keys(cache!.objects).sort()).toEqual([...described].sort());
    });
});
