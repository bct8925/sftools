/**
 * Extension Test Setup
 *
 * Each test file gets its own Chromium with the unpacked extension loaded
 * (real service worker, real chrome.storage / chrome.runtime). Each test gets a
 * fresh page. Salesforce traffic is faked with Playwright context routes, which
 * also intercept requests made by the extension's service worker.
 *
 * Live mode (SFTOOLS_LIVE=1, see live-org.ts): no routes; real connections for the
 * sf CLI orgs are stored in chrome.storage.local and requests reach Salesforce.
 */

import type { BrowserContext, Page, Worker } from 'playwright';
import { beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import {
    loadExtension,
    injectConnectionViaServiceWorker,
} from '../browser/services/extension-loader';
import { SalesforceClient } from '../browser/services/salesforce-client';
import {
    LIVE,
    getLiveOrgs,
    prepareLiveExtensionDir,
    toStoredConnections,
    type LiveOrg,
} from './live-org';

let context: BrowserContext | null = null;
let serviceWorker: Worker | null = null;
let extensionId = '';
let salesforce: SalesforceClient | null = null;
let currentPage: Page | null = null;
let pageErrors: Error[] = [];
let liveOrgs: { primary: LiveOrg; second: LiveOrg | null } | null = null;
let cleanupLiveDir: (() => void) | null = null;
/** Live mode: hosts whose requests failed at the network level (e.g. blocked by a firewall) */
const failedHosts = new Map<string, string>();

export interface ExtensionTestContext {
    page: Page;
    context: BrowserContext;
    serviceWorker: Worker;
    extensionId: string;
    salesforce: SalesforceClient;
    /** Uncaught errors thrown in the current page since the test started */
    pageErrors: Error[];
    /** Live mode only: the orgs whose connections are stored in the extension */
    liveOrgs: { primary: LiveOrg; second: LiveOrg | null } | null;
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
        liveOrgs,
    };
}

beforeAll(async () => {
    if (LIVE) {
        await setupLive();
        return;
    }

    const loaded = await loadExtension();
    context = loaded.context;
    serviceWorker = loaded.serviceWorker;
    extensionId = loaded.extensionId;

    salesforce = new SalesforceClient();
    salesforce.setCredentials('mock-access-token', 'https://test.salesforce.com');

    // Seed a Bearer connection into the real chrome.storage.local
    await injectConnectionViaServiceWorker(serviceWorker, salesforce);
});

async function setupLive(): Promise<void> {
    liveOrgs = getLiveOrgs();
    const { primary, second } = liveOrgs;

    const live = prepareLiveExtensionDir();
    cleanupLiveDir = live.cleanup;
    const loaded = await loadExtension({ extensionPath: live.dir });
    context = loaded.context;
    serviceWorker = loaded.serviceWorker;
    extensionId = loaded.extensionId;

    // Node-side client for the primary org: creates and cleans up test records
    salesforce = new SalesforceClient();
    salesforce.setCredentials(primary.accessToken, primary.instanceUrl);

    const connections = toStoredConnections(second ? [primary, second] : [primary]);
    // openRecord() links to the client's connection ID
    connections[0].id = salesforce.getConnectionId();
    await serviceWorker.evaluate(async conns => {
        await chrome.storage.local.set({ connections: conns });
    }, connections);

    context.on('requestfailed', request => {
        const { hostname } = new URL(request.url());
        if (!failedHosts.has(hostname)) {
            failedHosts.set(hostname, request.failure()?.errorText ?? 'failed');
        }
    });
}

afterAll(async () => {
    if (salesforce && LIVE) {
        await salesforce.cleanupAll();
    }
    if (failedHosts.size > 0) {
        const list = [...failedHosts].map(([host, error]) => `  ${host}: ${error}`).join('\n');
        console.warn(`[live] Requests that failed at the network level:\n${list}`);
    }
    if (context) {
        await context.close();
        context = null;
        serviceWorker = null;
    }
    cleanupLiveDir?.();
    cleanupLiveDir = null;
});

beforeEach(async () => {
    if (!context) throw new Error('Extension context not initialized');
    pageErrors = [];

    if (!LIVE) {
        // Never let Salesforce traffic leave the browser. Tests add MockRouter routes on
        // top; Playwright tries the most recently added route first.
        await context.route(/.*salesforce\.com\/.*/, route =>
            route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ records: [], totalSize: 0 }),
            })
        );
    }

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
