/**
 * Read a live org's access token and instance URL from the Salesforce CLI.
 *
 * Shared by scripts/refresh-test-token.js, the integration suite (token refresh on expiry) and the
 * live modes of the extension and VS Code suites. Never log the returned token.
 *
 * `sf org display` refreshes an expired token through the stored refresh token, but newer CLI
 * versions redact `accessToken` in its output ("[REDACTED] Use 'sf org auth show-access-token'...").
 * So: run `org display` (refresh + instance URL), then `org auth show-access-token` for the token,
 * falling back to the display value on older CLIs that don't have that command.
 */

import { execFileSync } from 'node:child_process';

/** Run `sf <args> --json` and return the parsed `result`; throws with sf's message on failure. */
function sfJson(args, sfPath = process.env.SF_CLI_PATH || 'sf') {
    let output;
    try {
        output = execFileSync(sfPath, [...args, '--json'], {
            encoding: 'utf-8',
            stdio: ['ignore', 'pipe', 'pipe'],
            env: { ...process.env, SF_DISABLE_TELEMETRY: 'true', SF_AUTOUPDATE_DISABLE: 'true' },
        });
    } catch (error) {
        // sf exits non-zero but still prints its JSON error on stdout
        output = error.stdout || '';
        if (!output) {
            throw new Error(`Could not run "${sfPath} ${args.join(' ')}": ${error.message}`);
        }
    }
    let data;
    try {
        data = JSON.parse(output);
    } catch {
        throw new Error(`Unexpected output from "${sfPath} ${args.join(' ')}"`);
    }
    if (data.status !== 0) {
        throw new Error(
            `"sf ${args.join(' ')}" failed: ${data.message || data.name || 'unknown error'}`
        );
    }
    return data.result;
}

function isRedacted(token) {
    return !token || /REDACTED/i.test(token) || /\s/.test(token);
}

/**
 * @param {string} alias org alias or username logged in to the CLI
 * @returns {{ accessToken: string, instanceUrl: string, username: string, orgId: string, alias: string }}
 */
export function getOrgAuth(alias) {
    let display;
    try {
        display = sfJson(['org', 'display', '--target-org', alias]);
    } catch (error) {
        throw new Error(
            `${error.message}\nLog in first: sf org login sfdx-url --sfdx-url-file <file> --alias ${alias}`
        );
    }
    let { accessToken } = display;
    if (isRedacted(accessToken)) {
        accessToken = sfJson([
            'org',
            'auth',
            'show-access-token',
            '--target-org',
            alias,
        ]).accessToken;
    }
    if (isRedacted(accessToken) || !display.instanceUrl) {
        throw new Error(`sf did not return an access token and instance URL for "${alias}"`);
    }
    return {
        accessToken,
        instanceUrl: display.instanceUrl.replace(/\/$/, ''),
        username: display.username,
        orgId: display.id,
        alias,
    };
}
