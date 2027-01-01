import { chromium, BrowserContext, Page, Worker } from 'playwright';
import path from 'path';
import type { SalesforceClient } from './salesforce-client';

interface ExtensionLoadResult {
    context: BrowserContext;
    extensionId: string;
    serviceWorker: Worker;
}

export interface LoadExtensionOptions {
    /** Directory holding manifest.json (default: the project root) */
    extensionPath?: string;
    /** Browser profile directory (default: a temporary one Playwright manages) */
    userDataDir?: string;
    /**
     * Run headless (default: true unless SFTOOLS_HEADED=1).
     * Headless uses Chromium's new headless mode, which loads extensions;
     * the old headless shell does not.
     */
    headless?: boolean;
}

/**
 * Load the unpacked Chrome extension in a Playwright Chromium persistent context.
 *
 * Requires a build in dist/ (manifest.json at the project root points into dist/).
 */
export async function loadExtension(
    options: LoadExtensionOptions = {}
): Promise<ExtensionLoadResult> {
    const extensionPath = options.extensionPath ?? path.resolve(process.cwd());
    const headless = options.headless ?? process.env.SFTOOLS_HEADED !== '1';

    // channel 'chromium' selects the full Chromium build, whose headless mode is
    // the "new" headless (a real browser without a window) and supports extensions.
    // Without it, headless: true would use chromium-headless-shell, which can't load them.
    const context = await chromium.launchPersistentContext(options.userDataDir ?? '', {
        channel: 'chromium',
        headless,
        args: [
            `--disable-extensions-except=${extensionPath}`,
            `--load-extension=${extensionPath}`,
            '--no-first-run',
            '--disable-gpu',
            '--disable-dev-shm-usage',
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            '--disable-background-timer-throttling',
            '--disable-hang-monitor',
            '--disable-popup-blocking',
            '--disable-prompt-on-repost',
            '--disable-sync',
            '--no-default-browser-check',
        ],
        viewport: { width: 1280, height: 720 },
    });

    // Set default timeout to 5 seconds for all operations
    // Individual operations can override this with explicit timeout parameters
    context.setDefaultTimeout(5000);

    // Wait for service worker to be ready and extract extension ID
    let [background] = context.serviceWorkers();
    if (!background) {
        background = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }

    // Extension ID is in the service worker URL: chrome-extension://<id>/...
    const extensionId = background.url().split('/')[2];

    return { context, extensionId, serviceWorker: background };
}

/**
 * Inject a connection into chrome.storage.local via the service worker
 * This happens BEFORE any page loads, so no flashing
 */
export async function injectConnectionViaServiceWorker(
    serviceWorker: Worker,
    salesforce: SalesforceClient
): Promise<void> {
    const connection = {
        id: salesforce.getConnectionId(),
        label: 'Test Connection',
        instanceUrl: salesforce.getInstanceUrl(),
        loginDomain: 'https://login.salesforce.com',
        accessToken: salesforce.getAccessToken(),
        refreshToken: null,
        clientId: null,
        createdAt: Date.now(),
        lastUsedAt: Date.now(),
    };

    // Inject the connection via service worker (no page needed)
    await serviceWorker.evaluate(async conn => {
        await chrome.storage.local.set({ connections: [conn] });
    }, connection);
}

/**
 * Navigate to extension app and wait for the home screen to render
 */
export async function navigateToApp(page: Page, extensionId: string): Promise<void> {
    await page.goto(`chrome-extension://${extensionId}/dist/pages/app/app.html`);
    await page.waitForSelector('[data-testid="home-screen"]', { timeout: 10000 });
}
