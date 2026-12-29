/**
 * Write .env.test, the integration suite's credentials file. Shared by
 * scripts/refresh-test-token.js and tests/integration/global-setup.ts.
 */

import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TEST_ENV_PATH = fileURLToPath(new URL('../../.env.test', import.meta.url));

/**
 * @param {{ accessToken: string, instanceUrl: string, orgAlias: string }} credentials
 * @param {string} [path] defaults to .env.test in the project root
 */
export function writeTestEnv({ accessToken, instanceUrl, orgAlias }, path = TEST_ENV_PATH) {
    // `mode` below only applies to a new file, so lock down an existing one before the token goes in
    if (existsSync(path)) chmodSync(path, 0o600);

    // SF_TEST_ORG lets the integration suite refresh an expired token through sf on its own.
    const content =
        `SF_ACCESS_TOKEN=${accessToken}\n` +
        `SF_INSTANCE_URL=${instanceUrl}\n` +
        `SF_TEST_ORG=${orgAlias}\n`;
    writeFileSync(path, content, { encoding: 'utf-8', mode: 0o600 });
}
