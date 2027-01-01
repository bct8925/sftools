import { defineConfig } from 'vitest/config';

/**
 * Live VS Code window tests: Playwright drives a real VS Code with the built extension, against
 * real orgs logged in to the sf CLI. Run with `npm run test:vscode:ui:live`. See tests/CLAUDE.md.
 */
export default defineConfig({
    test: {
        globals: true,
        environment: 'node',
        include: ['tests/vscode-ui/**/*.test.ts'],
        testTimeout: 120000,
        hookTimeout: 120000,
        pool: 'forks',
        fileParallelism: false,
    },
});
