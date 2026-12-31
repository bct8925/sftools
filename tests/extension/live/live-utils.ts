/**
 * Helpers for live tests that depend on how the service worker starts and which way
 * requests go.
 */

import type { Page, Request } from 'playwright';
import { extensionUrl, getExtensionContext } from '../test-utils';
import { installNativeHost, type NativeHost } from './native-host';

export interface SalesforceRequest {
    url: string;
    sentAt: number;
}

interface WorkerVersionUpdate {
    versions: { runningStatus: string }[];
}

/**
 * An extension page without sftools code. Playwright can't run code in a service worker after
 * a restart, and an app page would start the worker, so storage is read and written here.
 */
async function getStoragePage(): Promise<Page> {
    const { context } = getExtensionContext();
    const url = extensionUrl('manifest.json');
    const openPage = context.pages().find(page => page.url() === url);
    if (openPage) return openPage;

    const page = await context.newPage();
    await page.goto(url);
    return page;
}

/** Write to chrome.storage.local */
export async function setStorage(items: Record<string, unknown>): Promise<void> {
    const page = await getStoragePage();
    await page.evaluate(toStore => chrome.storage.local.set(toStore), items);
}

/** Read one key of chrome.storage.local */
export async function getStorage<T>(key: string): Promise<T | undefined> {
    const page = await getStoragePage();
    return page.evaluate(
        async name => (await chrome.storage.local.get(name))[name] as T | undefined,
        key
    );
}

/**
 * Stop the extension's service worker, as Chrome does after 30 idle seconds.
 * The next page that sends it a message starts it again.
 */
export async function stopServiceWorker(): Promise<void> {
    const { context } = getExtensionContext();
    const session = await context.newCDPSession(await getStoragePage());
    const stopped = new Promise<void>(resolve => {
        session.on('ServiceWorker.workerVersionUpdated', ({ versions }: WorkerVersionUpdate) => {
            if (versions.some(version => version.runningStatus === 'stopped')) resolve();
        });
    });
    await session.send('ServiceWorker.enable');
    await session.send('ServiceWorker.stopAllWorkers');
    await stopped;
    await session.detach();
}

/**
 * Record the requests the browser itself sends to Salesforce. Requests that go through the
 * proxy are sent by its Node process, so they never show up here.
 */
export function recordDirectRequests(): { requests: SalesforceRequest[]; stop: () => void } {
    const { context } = getExtensionContext();
    const requests: SalesforceRequest[] = [];
    const onRequest = (request: Request) => {
        const { hostname, origin, pathname } = new URL(request.url());
        if (!hostname.endsWith('.salesforce.com')) return;
        requests.push({ url: origin + pathname, sentAt: Date.now() });
    };
    context.on('request', onRequest);
    return { requests, stop: () => context.off('request', onRequest) };
}

/** Turn the proxy on with the given host installed, and leave the service worker stopped */
export async function setupColdStart(host: NativeHost): Promise<void> {
    const { userDataDir, extensionId } = getExtensionContext();
    installNativeHost(userDataDir, extensionId, host);
    await setStorage({ proxyEnabled: true });
    await stopServiceWorker();
}

export async function isProxyConnected(): Promise<boolean> {
    const { page } = getExtensionContext();
    return page.evaluate(
        async () => (await chrome.runtime.sendMessage({ type: 'getProxyInfo' })).connected
    );
}
