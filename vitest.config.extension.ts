import { defineConfig } from 'vitest/config';

/**
 * Extension tests: the built, unpacked extension loaded into Playwright's Chromium
 * (new headless mode), with the real service worker and real chrome.* APIs.
 * Salesforce is faked at the network layer with MockRouter.
 *
 * Run with `npm run test:extension` (builds first).
 */
export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['tests/extension/**/*.test.ts'],
        globalSetup: ['tests/extension/global-setup.ts'],
        setupFiles: ['tests/extension/setup.ts'],
        testTimeout: 60000,
        hookTimeout: 30000,
        pool: 'forks',
        // One browser at a time: each test file launches its own Chromium
        fileParallelism: false,
    },
});
