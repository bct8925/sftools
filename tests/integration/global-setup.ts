/**
 * Integration suite preflight (runs once, before any test file).
 *
 * - Loads .env.test (written by `npm run test:refresh-token -- <alias>`).
 * - Checks the access token. If it has expired and SF_TEST_ORG names an org logged in to the
 *   Salesforce CLI, gets a fresh token through `sf` (and rewrites .env.test); otherwise stops the
 *   run with a message that says what to run.
 * - Warns when the org's data storage is full, which makes every record-creating test fail with
 *   "storage limit exceeded".
 *
 * Test workers start after this and inherit the refreshed SF_ACCESS_TOKEN from process.env.
 */

import { config } from 'dotenv';
import { writeFileSync } from 'node:fs';
import { getOrgAuth } from '../../scripts/lib/sf-org-auth.js';
import { API_VERSION, tokenHelp } from './token-help.js';

async function getLimits(instanceUrl: string, accessToken: string): Promise<Response> {
    return fetch(`${instanceUrl}/services/data/v${API_VERSION}/limits`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    });
}

export default async function setup(): Promise<void> {
    config({ path: '.env.test', quiet: true });

    const orgAlias = process.env.SF_TEST_ORG;
    let accessToken = process.env.SF_ACCESS_TOKEN;
    let instanceUrl = process.env.SF_INSTANCE_URL?.replace(/\/$/, '');

    if ((!accessToken || !instanceUrl) && orgAlias) {
        ({ accessToken, instanceUrl } = getOrgAuth(orgAlias));
    }
    if (!accessToken || !instanceUrl) {
        throw new Error(`Missing SF_ACCESS_TOKEN / SF_INSTANCE_URL.\n${tokenHelp(orgAlias)}`);
    }

    let response = await getLimits(instanceUrl, accessToken);

    if (response.status === 401 && orgAlias) {
        console.log(`[integration] Access token rejected; refreshing through sf (${orgAlias})...`);
        ({ accessToken, instanceUrl } = getOrgAuth(orgAlias));
        writeFileSync(
            '.env.test',
            `SF_ACCESS_TOKEN=${accessToken}\nSF_INSTANCE_URL=${instanceUrl}\nSF_TEST_ORG=${orgAlias}\n`,
            { encoding: 'utf-8', mode: 0o600 }
        );
        response = await getLimits(instanceUrl, accessToken);
    }
    if (response.status === 401) {
        throw new Error(
            `The access token in .env.test is expired or invalid.\n${tokenHelp(orgAlias)}`
        );
    }
    if (!response.ok) {
        throw new Error(`Salesforce preflight failed: HTTP ${response.status} from ${instanceUrl}`);
    }

    process.env.SF_ACCESS_TOKEN = accessToken;
    process.env.SF_INSTANCE_URL = instanceUrl;

    const limits = (await response.json()) as Record<string, { Max: number; Remaining: number }>;
    const storage = limits.DataStorageMB;
    if (storage && storage.Remaining <= 0) {
        console.warn(
            `\n[integration] WARNING: ${instanceUrl} has no data storage left ` +
                `(${storage.Remaining} of ${storage.Max} MB remaining).\n` +
                '  Tests that create records will fail with "storage limit exceeded".\n' +
                '  Free some storage in the org (Setup > Storage Usage shows what uses it).\n'
        );
    }
}
