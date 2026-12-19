/**
 * Extension Test Setup
 *
 * Each test file gets its own Chromium with the unpacked extension loaded
 * (real service worker, real chrome.storage / chrome.runtime). Each test gets a
 * fresh page. Salesforce traffic is faked with Playwright context routes, which
 * also intercept requests made by the extension's service worker.
 */

import type { BrowserContext, Page, Worker } from 'playwright';
import { beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import {
    loadExtension,
    injectConnectionViaServiceWorker,
} from '../browser/services/extension-loader';
import { SalesforceClient } from '../browser/services/salesforce-client';

let context: BrowserContext | null = null;
let serviceWorker: Worker | null = null;
let extensionId = '';
let salesforce: SalesforceClient | null = null;
let currentPage: Page | null = null;
let pageErrors: Error[] = [];

export interface ExtensionTestContext {
    page: Page;
    context: BrowserContext;
    serviceWorker: Worker;
    extensionId: string;
    salesforce: SalesforceClient;
    /** Uncaught errors thrown in the current page since the test started */
    pageErrors: Error[];
}

/**
 * Get the current test context. Must be called within a test.
 */
export function getExtensionContext(): ExtensionTestContext {
    if (!context || !serviceWorker || !salesforce || !currentPage) {
        throw new Error('Extension test context not initialized. Are you inside a test?');
    }
    return {
        page: currentPage,
        context,
        serviceWorker,
        extensionId,
        salesforce,
        pageErrors,
    };
}

beforeAll(async () => {
    const loaded = await loadExtension();
    context = loaded.context;
    serviceWorker = loaded.serviceWorker;
    extensionId = loaded.extensionId;

    salesforce = new SalesforceClient();
    salesforce.setCredentials('mock-access-token', 'https://test.salesforce.com');

    // Seed a Bearer connection into the real chrome.storage.local
    await injectConnectionViaServiceWorker(serviceWorker, salesforce);
});

afterAll(async () => {
    if (context) {
        await context.close();
        context = null;
        serviceWorker = null;
    }
});

beforeEach(async () => {
    if (!context) throw new Error('Extension context not initialized');
    pageErrors = [];

    // Never let Salesforce traffic leave the browser. Tests add MockRouter routes on
    // top; Playwright tries the most recently added route first.
    await context.route(/.*salesforce\.com\/.*/, route =>
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ records: [], totalSize: 0 }),
        })
    );

    currentPage = await context.newPage();
    currentPage.on('pageerror', error => pageErrors.push(error));
});

afterEach(async () => {
    if (currentPage) {
        await currentPage.close().catch(() => {});
        currentPage = null;
    }
    if (context) {
        await context.unrouteAll({ behavior: 'ignoreErrors' });
    }
});
