/** Shared constants and messages for the integration suite's token handling. */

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
