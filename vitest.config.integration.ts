import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        globalSetup: './tests/integration/global-setup.ts',
        setupFiles: './tests/integration/setup.ts',
        include: ['tests/integration/**/*.test.{js,ts}'],
        testTimeout: 30000, // 30s for API calls
        hookTimeout: 60000, // 60s for cleanup sweeps
        pool: 'threads',
        // Sequential to avoid rate limits and cross-file interference in the shared org
        fileParallelism: false,
    },
});
