/**
 * Test Utilities for Extension Tests
 *
 * Navigation helpers for the real chrome-extension:// pages. Page objects are
 * shared with the frontend suite (tests/browser/pages).
 */

import { getExtensionContext, ExtensionTestContext } from './setup';
import { MockRouter } from '../shared/mocks/index.js';
import type { Page } from 'playwright';
import { QueryTabPage } from '../browser/pages/query-tab.page';
import { ApexTabPage } from '../browser/pages/apex-tab.page';
import { RecordPage } from '../browser/pages/record.page';
import { RestApiTabPage } from '../browser/pages/rest-api-tab.page';
import { SettingsTabPage } from '../browser/pages/settings-tab.page';
import { DataImportTabPage } from '../browser/pages/data-import-tab.page';
import { DebugLogsTabPage } from '../browser/pages/debug-logs-tab.page';
import { EventsTabPage } from '../browser/pages/events-tab.page';
import { SchemaPage } from '../browser/pages/schema.page';

/**
 * Page objects shared with the frontend suite. Not imported from
 * tests/browser/test-utils, because that module registers the frontend hooks.
 */
export function createPageObjects(page: Page) {
    return {
        queryTab: new QueryTabPage(page),
        apexTab: new ApexTabPage(page),
        recordPage: new RecordPage(page),
        restApiTab: new RestApiTabPage(page),
        settingsTab: new SettingsTabPage(page),
        dataImportTab: new DataImportTabPage(page),
        debugLogsTab: new DebugLogsTabPage(page),
        eventsTab: new EventsTabPage(page),
        schemaPage: new SchemaPage(page),
    };
}

/**
 * Apply a MockRouter to the whole browser context (pages and service worker)
 */
export async function setupMocks(router: MockRouter): Promise<void> {
    const { context } = getExtensionContext();
    await router.setup(context);
}

/**
 * Build a chrome-extension:// URL for a path inside the unpacked extension
 */
export function extensionUrl(relativePath: string): string {
    const { extensionId } = getExtensionContext();
    return `chrome-extension://${extensionId}/${relativePath}`;
}

/**
 * Open the main app page and wait for the home screen
 */
export async function openApp(): Promise<void> {
    const { page } = getExtensionContext();
    await page.goto(extensionUrl('dist/pages/app/app.html'));
    await page.waitForSelector('[data-testid="home-screen"]', { timeout: 10000 });
}

/**
 * Open the record viewer page for a record
 */
export async function openRecord(objectType: string, recordId: string): Promise<void> {
    const { page, salesforce } = getExtensionContext();
    const params = new URLSearchParams({
        objectType,
        recordId,
        connectionId: salesforce.getConnectionId(),
    });
    await page.goto(extensionUrl(`dist/pages/record/record.html?${params}`));
}

export { getExtensionContext, MockRouter };
export type { ExtensionTestContext };
