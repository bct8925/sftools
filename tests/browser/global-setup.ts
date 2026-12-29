/**
 * Vitest Global Setup — runs once before all test files.
 *
 * Starts the Vite dev server and a Playwright browser server so that
 * individual test files (via setup.ts) can connect without paying the
 * startup cost each time.
 */

import { chromium, BrowserServer } from 'playwright';
import { startViteServer, ViteServer } from './helpers/vite-server';

let viteServer: ViteServer | null = null;
let browserServer: BrowserServer | null = null;

// Preferred port only: Vite takes the next free one when another run holds it
const VITE_PORT = parseInt(process.env.VITE_PORT || '5174');

export async function setup() {
    viteServer = await startViteServer(VITE_PORT);
    console.log(`Vite dev server ready at ${viteServer.baseUrl}`);

    browserServer = await chromium.launchServer({
        headless: true,
        args: [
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
    });

    // Expose to worker processes via env vars
    process.env.BROWSER_WS_ENDPOINT = browserServer.wsEndpoint();
    process.env.VITE_BASE_URL = viteServer.baseUrl;

    console.log('Browser server ready');
}

export async function teardown() {
    if (browserServer) {
        await browserServer.close();
        browserServer = null;
    }
    if (viteServer) {
        await viteServer.close();
        viteServer = null;
    }
}
