#!/usr/bin/env node
// Fake Salesforce CLI for the extension-host tests (set as sftools.sfPath).
// Returns canned --json output for the commands sftools runs, and appends each
// invocation to $FAKE_SF_LOG so tests can see what the extension asked for.
// Orgs point at $FAKE_SF_INSTANCE_URL, a local fake Salesforce server.

import { appendFileSync } from 'fs';

const args = process.argv.slice(2);
const instanceUrl = process.env.FAKE_SF_INSTANCE_URL || 'http://127.0.0.1:9';
const log = process.env.FAKE_SF_LOG;
if (log) appendFileSync(log, JSON.stringify(args) + '\n');

export const ORGS = [
    { username: 'admin@sftools.test', alias: 'dev', isDefaultUsername: true },
    { username: 'qa@sftools.test', alias: 'qa' },
];

function flag(name) {
    const index = args.indexOf(name);
    return index === -1 ? undefined : args[index + 1];
}

function ok(result) {
    process.stdout.write(JSON.stringify({ status: 0, result, warnings: [] }) + '\n');
    process.exit(0);
}

function fail(name, message, code = 1) {
    process.stdout.write(JSON.stringify({ status: code, name, message }) + '\n');
    process.exit(code);
}

const command = args
    .filter(a => !a.startsWith('-'))
    .slice(0, 3)
    .join(' ');
const target = flag('--target-org');
const known = target ? ORGS.find(o => o.username === target || o.alias === target) : undefined;

switch (true) {
    case command.startsWith('org list'):
        ok({
            nonScratchOrgs: ORGS.map(org => ({
                ...org,
                instanceUrl,
                loginUrl: instanceUrl,
                orgId: '00DFAKEORG000001',
                connectedStatus: 'Connected',
            })),
            scratchOrgs: [],
            sandboxes: [],
            devHubs: [],
            other: [],
        });
        break;
    case command.startsWith('org auth show-access-token'):
    case command.startsWith('org display'):
        if (!known)
            fail('NamedOrgNotFoundError', `No authorization information found for ${target}.`);
        ok({
            username: known.username,
            instanceUrl,
            accessToken: `fake-token-${known.alias}`,
        });
        break;
    case command.startsWith('org open'):
        if (!known)
            fail('NamedOrgNotFoundError', `No authorization information found for ${target}.`);
        ok({ url: `${instanceUrl}/secur/frontdoor.jsp?sid=fake`, username: known.username });
        break;
    case command.startsWith('config set'):
        ok({ successes: [{ name: 'target-org', value: args[2] }], failures: [] });
        break;
    default:
        fail('CommandNotFound', `fake sf: unsupported command "${args.join(' ')}"`, 127);
}
