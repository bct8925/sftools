#!/usr/bin/env node

/**
 * Write .env.test (SF_ACCESS_TOKEN, SF_INSTANCE_URL, SF_TEST_ORG) from an org logged in to the
 * Salesforce CLI.
 *
 * Usage: npm run test:refresh-token -- <org-alias>
 *    or: SF_TEST_ORG=<org-alias> npm run test:refresh-token
 *
 * The alias falls back to `sftools-test`. The access token is never printed. .env.test is gitignored.
 */

import { writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { getOrgAuth } from './lib/sf-org-auth.js';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const orgAlias = process.argv[2] || process.env.SF_TEST_ORG || 'sftools-test';

try {
    console.log(`Fetching org info for: ${orgAlias}...`);
    const { accessToken, instanceUrl } = getOrgAuth(orgAlias);

    // SF_TEST_ORG lets the integration suite refresh an expired token through sf on its own.
    const envContent =
        `SF_ACCESS_TOKEN=${accessToken}\n` +
        `SF_INSTANCE_URL=${instanceUrl}\n` +
        `SF_TEST_ORG=${orgAlias}\n`;
    writeFileSync(join(projectRoot, '.env.test'), envContent, { encoding: 'utf-8', mode: 0o600 });

    console.log('✅ Updated .env.test:');
    console.log(`   Org alias:    ${orgAlias}`);
    console.log(`   Instance URL: ${instanceUrl}`);
} catch (error) {
    console.error('❌ Error:', error.message);
    process.exit(1);
}
