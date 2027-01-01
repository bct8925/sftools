// Live tests for sftools in a real VS Code extension host (SFTOOLS_LIVE=1,
// `npm run test:vscode:live`). sftools.sfPath points at the real sf CLI, which has both test
// orgs logged in; requests go to the real orgs.
//
// The tests send the messages a webview sends (storage:get, fetch, host:setDefaultOrg) through
// the extension's own request handler (activate() returns it when SFTOOLS_VSCODE_TEST=1), so the
// org list, sf CLI calls, token handling and HTTP are all real. The webview-to-host message
// channel itself is covered by the default suite.
//
// Changes in the org: none (read-only queries). Changes on disk: the throwaway workspace's
// .sf/config.json (target-org), created and deleted by run-tests.mjs.
//
// Test IDs: VS-L-001 .. VS-L-004

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

const EXTENSION_ID = 'sftools.sftools-vscode';
const API_VERSION = '62.0';
/** Placeholder the webview sends; the host swaps in the real token from the sf CLI */
const SF_CLI_ACCESS_TOKEN = 'sf-cli-managed-token';

interface LiveOrg {
    alias: string;
    username: string;
    instanceUrl: string;
    orgId: string;
}

interface Connection {
    id: string;
    label: string;
    instanceUrl: string;
    accessToken: string;
    isDefault: boolean;
    username: string;
}

interface FetchResponse {
    success: boolean;
    status: number;
    data?: string;
    error?: string;
}

type HandleRequest = (message: Record<string, unknown>, panelId: string) => Promise<unknown>;

const [primary, second] = JSON.parse(process.env.SFTOOLS_LIVE_ORGS || '[]') as LiveOrg[];
let handleRequest: HandleRequest;

async function connections(): Promise<Connection[]> {
    const result = (await handleRequest(
        { type: 'storage:get', keys: ['connections'] },
        'live'
    )) as {
        connections?: Connection[];
    };
    return result.connections ?? [];
}

async function defaultConnection(): Promise<Connection> {
    const conn = (await connections()).find(c => c.isDefault);
    assert.ok(conn, 'no default connection');
    return conn;
}

/** SOQL through the host, as the Query tab sends it */
async function query<T>(conn: Connection, soql: string): Promise<T[]> {
    const response = (await handleRequest(
        {
            type: 'fetch',
            url: `${conn.instanceUrl}/services/data/v${API_VERSION}/query?q=${encodeURIComponent(soql)}`,
            options: {
                method: 'GET',
                headers: { Authorization: `Bearer ${SF_CLI_ACCESS_TOKEN}` },
            },
            connectionId: conn.id,
        },
        'live'
    )) as FetchResponse;
    assert.ok(
        response.success,
        `query failed: ${response.status} ${response.error ?? response.data}`
    );
    return (JSON.parse(response.data!) as { records: T[] }).records;
}

async function organizationId(conn: Connection): Promise<string> {
    const [org] = await query<{ Id: string }>(conn, 'SELECT Id FROM Organization');
    return org.Id;
}

function projectTargetOrg(): string | undefined {
    const file = path.join(process.env.SFTOOLS_TEST_WORKSPACE!, '.sf', 'config.json');
    return (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>)['target-org'];
}

async function setDefaultOrg(username: string): Promise<unknown> {
    return handleRequest({ type: 'host:setDefaultOrg', username }, 'live');
}

describe('sftools in VS Code against live orgs', function () {
    this.timeout(120000);

    before(async () => {
        assert.ok(primary && second, 'SFTOOLS_LIVE_ORGS must list two orgs');
        const extension = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(extension, `${EXTENSION_ID} is not installed in the test host`);
        const api = (await extension.activate()) as { handleRequest?: HandleRequest } | undefined;
        assert.ok(api?.handleRequest, 'activate() did not return the test API');
        handleRequest = api.handleRequest;
    });

    after(async () => {
        // Leave the primary org as the default again
        if (handleRequest !== undefined)
            await setDefaultOrg(primary.username).catch(() => undefined);
    });

    it('VS-L-001: the org list shows both orgs from the sf CLI', async () => {
        const list = await connections();
        for (const org of [primary, second]) {
            const conn = list.find(c => c.username === org.username);
            assert.ok(conn, `${org.alias} missing from the org list`);
            assert.strictEqual(conn.label, org.alias);
            assert.strictEqual(conn.instanceUrl, org.instanceUrl);
            // Real tokens never reach the webview
            assert.strictEqual(conn.accessToken, SF_CLI_ACCESS_TOKEN);
        }
        assert.strictEqual((await defaultConnection()).username, primary.username);
    });

    it('VS-L-002: a query against the default org returns real rows', async () => {
        const conn = await defaultConnection();
        const users = await query<{ Id: string; Name: string }>(
            conn,
            'SELECT Id, Name FROM User WHERE IsActive = true ORDER BY Name LIMIT 5'
        );
        assert.ok(users.length > 0, 'expected active users');
        assert.ok(users.every(u => /^005/.test(u.Id)));
        assert.strictEqual(await organizationId(conn), primary.orgId);
    });

    it('VS-L-003: switching the default org sends queries to the other org', async () => {
        const result = (await setDefaultOrg(second.username)) as {
            success: boolean;
            scope: string;
        };
        assert.deepStrictEqual(result, { success: true, scope: 'project' });
        assert.strictEqual(projectTargetOrg(), second.username);

        const conn = await defaultConnection();
        assert.strictEqual(conn.username, second.username);
        assert.strictEqual(await organizationId(conn), second.orgId);

        await setDefaultOrg(primary.username);
        assert.strictEqual(projectTargetOrg(), primary.username);
        assert.strictEqual(await organizationId(await defaultConnection()), primary.orgId);
    });

    it('VS-L-004: a failed org list refresh keeps the orgs, and they still work', async () => {
        // Setup
        const settings = vscode.workspace.getConfiguration('sftools');
        const sfPath = settings.get<string>('sfPath');
        const before = (await connections()).map(c => c.id);
        const refresh = () =>
            handleRequest({ type: 'host:refreshOrgs' }, 'live') as Promise<{ success: boolean }>;

        try {
            // Test: only the failure is made up, by pointing sftools at a CLI that isn't there
            await settings.update(
                'sfPath',
                '/nonexistent/sf',
                vscode.ConfigurationTarget.Workspace
            );
            const failed = await refresh();
            const after = (await connections()).map(c => c.id);

            // Asserts. Counts only: the list holds every org the user is logged in to
            assert.strictEqual(failed.success, false);
            assert.strictEqual(after.length, before.length);
            assert.ok([primary, second].every(org => after.includes(org.username)));
        } finally {
            await settings.update('sfPath', sfPath, vscode.ConfigurationTarget.Workspace);
        }
        assert.strictEqual((await refresh()).success, true);
        assert.strictEqual(await organizationId(await defaultConnection()), primary.orgId);
    });
});
