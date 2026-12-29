/** Shared constants, messages and org lookup for the integration suite's token handling. */

import { getOrgAuth } from '../../scripts/lib/sf-org-auth.js';

export const API_VERSION = '62.0';

/** What to run when the access token is missing or expired. */
export function tokenHelp(orgAlias?: string): string {
    const alias = orgAlias || 'sftools-test';
    return (
        'Get a fresh token from the Salesforce CLI:\n' +
        `  npm run test:refresh-token -- ${alias}\n` +
        `If the org isn't logged in: sf org login sfdx-url --sfdx-url-file <file> --alias ${alias}\n` +
        'With SF_TEST_ORG set in .env.test (refresh-token writes it), the suite refreshes expired tokens itself.'
    );
}

/**
 * Auth for SF_TEST_ORG from the Salesforce CLI. Throws when it's a different org than
 * SF_INSTANCE_URL, so a token refresh never moves the run to another org.
 */
export function getMatchingOrgAuth(
    orgAlias: string,
    instanceUrl?: string
): ReturnType<typeof getOrgAuth> {
    const auth = getOrgAuth(orgAlias);
    if (instanceUrl && auth.instanceUrl !== instanceUrl) {
        throw new Error(
            `SF_TEST_ORG (${orgAlias}) points at ${auth.instanceUrl}, not SF_INSTANCE_URL (${instanceUrl}).\n${tokenHelp(orgAlias)}`
        );
    }
    return auth;
}
