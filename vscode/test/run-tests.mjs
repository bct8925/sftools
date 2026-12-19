// Runs the extension-host tests in a real VS Code (downloaded by @vscode/test-electron).
//
//   npm --prefix vscode test        (from the repo root: npm run test:vscode)
//
// On Linux without a display it re-runs itself under xvfb-run. Environment:
//   VSCODE_TEST_VERSION  VS Code version to download (default: stable)
//   VSCODE_TEST_GREP     only run tests whose title matches (mocha grep)
//   SFTOOLS_LIVE=1       live mode: the real sf CLI and real orgs instead of the fakes
//                        (npm run test:vscode:live). Orgs: SFTOOLS_LIVE_ORG (default
//                        sftools-test) and SFTOOLS_LIVE_ORG_2 (default sftools-test-2), both
//                        logged in to sf. Runs test/suite/live.test.ts only.

import { spawnSync } from 'child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { runTests } from '@vscode/test-electron';
import { startFakeSalesforce } from './fixtures/fake-salesforce.mjs';
import { getOrgAuth } from '../../scripts/lib/sf-org-auth.js';

const here = dirname(fileURLToPath(import.meta.url));
const extensionRoot = resolve(here, '..');
const live = process.env.SFTOOLS_LIVE === '1';

if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.SFTOOLS_UNDER_XVFB) {
    const result = spawnSync(
        'xvfb-run',
        [
            '-a',
            '--server-args=-screen 0 1280x1024x24',
            process.execPath,
            fileURLToPath(import.meta.url),
        ],
        { stdio: 'inherit', env: { ...process.env, SFTOOLS_UNDER_XVFB: '1' } }
    );
    if (result.error) {
        console.error(`Could not start xvfb-run (install Xvfb): ${result.error.message}`);
        process.exit(1);
    }
    process.exit(result.status ?? 1);
}

/** Live mode: the real sf CLI on PATH (or SF_CLI_PATH) and the two orgs it must know */
function liveSetup() {
    const which = spawnSync('which', [process.env.SF_CLI_PATH || 'sf'], { encoding: 'utf8' });
    const sfPath = process.env.SF_CLI_PATH || which.stdout.trim();
    if (!sfPath) {
        console.error('Live mode needs the sf CLI on PATH (or SF_CLI_PATH).');
        process.exit(1);
    }
    const aliases = [
        process.env.SFTOOLS_LIVE_ORG || 'sftools-test',
        process.env.SFTOOLS_LIVE_ORG_2 || 'sftools-test-2',
    ];
    let orgs;
    try {
        // Only the username, instance and org ID go to the tests; tokens stay with sf
        orgs = aliases.map(alias => {
            const { username, instanceUrl, orgId } = getOrgAuth(alias);
            return { alias, username, instanceUrl, orgId };
        });
    } catch (error) {
        console.error(`Live mode: ${error.message}`);
        process.exit(1);
    }
    return { sfPath, orgs };
}

const liveConfig = live ? liveSetup() : null;

const scratch = mkdtempSync(join(tmpdir(), 'sftools-vscode-test-'));
const workspace = join(scratch, 'workspace');
const fakeSf = join(here, 'fixtures', 'fake-sf.mjs');
mkdirSync(join(workspace, '.vscode'), { recursive: true });
writeFileSync(
    join(workspace, '.vscode', 'settings.json'),
    JSON.stringify(
        {
            'sftools.sfPath': liveConfig ? liveConfig.sfPath : fakeSf,
            'sftools.openOrgIn': 'externalBrowser',
            'security.workspace.trust.enabled': false,
        },
        null,
        4
    )
);
if (liveConfig) {
    // A Salesforce project, so switching the default org writes the workspace's .sf/config.json
    // instead of the global sf config. The primary org starts as the default.
    writeFileSync(
        join(workspace, 'sfdx-project.json'),
        JSON.stringify({ packageDirectories: [{ path: 'force-app', default: true }] })
    );
    mkdirSync(join(workspace, '.sf'), { recursive: true });
    writeFileSync(
        join(workspace, '.sf', 'config.json'),
        JSON.stringify({ 'target-org': liveConfig.orgs[0].username })
    );
}

// Keep VS Code from calling home during the run (marketplace, updates, AI features)
mkdirSync(join(scratch, 'user-data', 'User'), { recursive: true });
writeFileSync(
    join(scratch, 'user-data', 'User', 'settings.json'),
    JSON.stringify({
        'extensions.autoCheckUpdates': false,
        'extensions.autoUpdate': false,
        'update.mode': 'none',
        'telemetry.telemetryLevel': 'off',
        'chat.disableAIFeatures': true,
        'workbench.startupEditor': 'none',
    })
);

const salesforce = live ? null : await startFakeSalesforce();
let exitCode = 0;
try {
    await runTests({
        version: process.env.VSCODE_TEST_VERSION || 'stable',
        cachePath: join(extensionRoot, '.vscode-test'),
        extensionDevelopmentPath: extensionRoot,
        extensionTestsPath: join(extensionRoot, 'out', 'test', 'suite', 'index.js'),
        launchArgs: [
            workspace,
            '--disable-extensions',
            '--disable-workspace-trust',
            '--skip-welcome',
            '--skip-release-notes',
            '--disable-gpu',
            // Containers often have a 64 MB /dev/shm, which crashes the renderer
            '--disable-dev-shm-usage',
            '--no-sandbox',
            `--user-data-dir=${join(scratch, 'user-data')}`,
            `--extensions-dir=${join(scratch, 'extensions')}`,
        ],
        extensionTestsEnv: {
            SFTOOLS_VSCODE_TEST: '1',
            SFTOOLS_TEST_WORKSPACE: workspace,
            VSCODE_TEST_GREP: process.env.VSCODE_TEST_GREP ?? '',
            ...(liveConfig
                ? { SFTOOLS_LIVE: '1', SFTOOLS_LIVE_ORGS: JSON.stringify(liveConfig.orgs) }
                : {
                      FAKE_SF_INSTANCE_URL: salesforce.url,
                      FAKE_SF_LOG: join(scratch, 'sf-calls.log'),
                  }),
        },
    });
} catch (error) {
    console.error('Extension-host tests failed:', error instanceof Error ? error.message : error);
    exitCode = 1;
} finally {
    salesforce?.close();
    rmSync(scratch, { recursive: true, force: true });
}
process.exit(exitCode);
