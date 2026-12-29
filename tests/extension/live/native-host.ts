/**
 * Native messaging hosts for the live tests, installed only in the test's own browser profile.
 * Chromium looks in <profile>/NativeMessagingHosts, so the developer's own proxy install
 * (sftools-proxy/install.js) is neither used nor changed.
 */

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const HOST_NAME = 'com.sftools.proxy';

/** What each host runs: the real proxy, or a process that starts but never answers */
const HOST_COMMANDS = {
    real: `exec "${process.execPath}" "${path.resolve('sftools-proxy/src/index.js')}"`,
    silent: 'exec sleep 120',
};

export type NativeHost = keyof typeof HOST_COMMANDS | 'missing';

/** Install the given host for the extension, replacing the one from an earlier test */
export function installNativeHost(
    userDataDir: string,
    extensionId: string,
    host: NativeHost
): void {
    const hostsDir = path.join(userDataDir, 'NativeMessagingHosts');
    rmSync(hostsDir, { recursive: true, force: true });
    if (host === 'missing') return;

    mkdirSync(hostsDir, { recursive: true });
    const scriptPath = path.join(hostsDir, 'host.sh');
    writeFileSync(scriptPath, `#!/bin/bash\n${HOST_COMMANDS[host]}\n`, { mode: 0o755 });
    writeFileSync(
        path.join(hostsDir, `${HOST_NAME}.json`),
        JSON.stringify({
            name: HOST_NAME,
            description: 'sftools live test host',
            path: scriptPath,
            type: 'stdio',
            allowed_origins: [`chrome-extension://${extensionId}/`],
        })
    );
}
