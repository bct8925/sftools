import { defineConfig } from 'vitest/config';

/**
 * Extension tests: the built, unpacked extension loaded into Playwright's Chromium
 * (new headless mode), with the real service worker and real chrome.* APIs.
 * Salesforce is faked at the network layer with MockRouter.
 *
 * Run with `npm run test:extension` (builds first).
 *
 * SFTOOLS_LIVE=1 (`npm run test:extension:live`) runs tests/extension/live/ instead, against
 * real orgs logged in to the sf CLI. See tests/CLAUDE.md.
 */

const live = process.env.SFTOOLS_LIVE === '1';

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: live
            ? ['tests/extension/live/**/*.test.ts']
            : ['tests/extension/specs/**/*.test.ts'],
        globalSetup: ['tests/extension/global-setup.ts'],
        setupFiles: ['tests/extension/setup.ts'],
        testTimeout: live ? 120000 : 60000,
        hookTimeout: live ? 60000 : 30000,
        pool: 'forks',
        // One browser at a time: each test file launches its own Chromium
        fileParallelism: false,
    },
});
