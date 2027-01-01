// Smoke tests for sftools in a real VS Code extension host.
// sf CLI: test/fixtures/fake-sf.mjs (via sftools.sfPath). Salesforce: a local fake
// server started by test/run-tests.mjs (FAKE_SF_INSTANCE_URL).

import * as assert from 'assert';
import * as fs from 'fs';
import * as vscode from 'vscode';

const EXTENSION_ID = 'sftools.sftools-vscode';

interface RecordedRequest {
    method: string;
    path: string;
    search: string;
    authorization: string | null;
}

async function waitFor<T>(
    description: string,
    probe: () => T | undefined | Promise<T | undefined>,
    timeoutMs = 20000
): Promise<T> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
        const value = await probe();
        if (value) return value;
        if (Date.now() > deadline) throw new Error(`Timed out waiting for ${description}`);
        await new Promise(resolve => setTimeout(resolve, 200));
    }
}

/** Argument lists the extension passed to the fake sf CLI */
function sfCalls(): string[][] {
    const log = process.env.FAKE_SF_LOG!;
    if (!fs.existsSync(log)) return [];
    return fs
        .readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as string[]);
}

function sfCallCount(command: string): number {
    return sfCalls().filter(args => args.join(' ').startsWith(command)).length;
}

async function salesforceRequests(): Promise<RecordedRequest[]> {
    const response = await fetch(`${process.env.FAKE_SF_INSTANCE_URL}/__requests`);
    return (await response.json()) as RecordedRequest[];
}

function sftoolsWebviewTabs(): vscode.Tab[] {
    return vscode.window.tabGroups.all
        .flatMap(group => group.tabs)
        .filter(
            tab =>
                tab.input instanceof vscode.TabInputWebview &&
                tab.input.viewType.endsWith('sftools')
        );
}

describe('sftools in VS Code', () => {
    before(async () => {
        const extension = vscode.extensions.getExtension(EXTENSION_ID);
        assert.ok(extension, `${EXTENSION_ID} is not installed in the test host`);
        await extension.activate();
    });

    afterEach(async () => {
        await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    });

    it('VS-E-001: activates', () => {
        const extension = vscode.extensions.getExtension(EXTENSION_ID)!;
        assert.strictEqual(extension.isActive, true);
    });

    it('VS-E-002: registers every contributed command', async () => {
        const extension = vscode.extensions.getExtension(EXTENSION_ID)!;
        const contributed = (
            extension.packageJSON.contributes.commands as Array<{ command: string }>
        ).map(c => c.command);
        assert.ok(contributed.length > 10, 'expected the manifest to contribute commands');

        const registered = new Set(await vscode.commands.getCommands(true));
        const missing = contributed.filter(command => !registered.has(command));
        assert.deepStrictEqual(missing, []);
    });

    it('VS-E-003: uses the sf CLI from sftools.sfPath', () => {
        const sfPath = vscode.workspace.getConfiguration('sftools').get<string>('sfPath');
        assert.ok(sfPath?.endsWith('fake-sf.mjs'), `sftools.sfPath is ${sfPath}`);
    });

    it('VS-E-004: refreshes the org list from the sf CLI', async () => {
        const before = sfCallCount('org list');
        await vscode.commands.executeCommand('sftools.refreshOrgs');
        assert.ok(sfCallCount('org list') > before, 'expected sftools to run "sf org list"');
        assert.ok(
            sfCalls().some(args => args.join(' ') === 'org list --json --skip-connection-status')
        );
    });

    it('VS-E-005: opens the main panel as a webview', async () => {
        await vscode.commands.executeCommand('sftools.open');
        const tab = await waitFor('the sftools panel', () => sftoolsWebviewTabs()[0]);
        assert.strictEqual(tab.label, 'sftools');
        assert.strictEqual(tab.isActive, true);
    });

    it('VS-E-006: opens a tool panel by command', async () => {
        await vscode.commands.executeCommand('sftools.openQuery');
        const tab = await waitFor('the Query panel', () =>
            sftoolsWebviewTabs().find(t => t.label === 'sftools: Query')
        );
        assert.ok(tab);
    });

    it('VS-E-007: the webview reaches Salesforce through the host with the sf CLI token', async () => {
        const before = (await salesforceRequests()).length;
        await vscode.commands.executeCommand('sftools.open');
        await waitFor('the sftools panel', () => sftoolsWebviewTabs()[0]);

        // The app loads in the webview, gets its connections from the host (sf org list),
        // and calls Salesforce through the host, which adds the token from the CLI.
        const requests = await waitFor('a Salesforce request from the new panel', async () => {
            const all = await salesforceRequests();
            return all.length > before ? all.slice(before) : undefined;
        });
        assert.ok(
            requests.some(r => /^\/services\/data\/v[\d.]+\/?$/.test(r.path)),
            `unexpected requests: ${JSON.stringify(requests)}`
        );
        // The default org (dev) is used, with the real token; the webview's placeholder
        // token never leaves the host
        for (const request of requests) {
            assert.strictEqual(request.authorization, 'Bearer fake-token-dev');
        }
        assert.ok(
            sfCalls().some(
                args =>
                    args.join(' ') ===
                    'org auth show-access-token --target-org admin@sftools.test --json'
            ),
            'expected sftools to ask the sf CLI for the default org token'
        );
    });

    it('VS-E-008: loads the app in the side bar view', async () => {
        const before = (await salesforceRequests()).length;
        await vscode.commands.executeCommand('workbench.view.extension.sftools');
        await waitFor('a Salesforce request from the side bar app', async () =>
            (await salesforceRequests()).length > before ? true : undefined
        );
        await vscode.commands.executeCommand('workbench.action.closeSidebar');
    });
});
