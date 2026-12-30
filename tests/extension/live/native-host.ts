/**
 * Native messaging hosts for the extension tests, installed only in the test's own browser profile.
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

/** File the running host writes its process ID to, so a test can make it drop */
export function getHostPidPath(userDataDir: string): string {
    return path.join(userDataDir, 'NativeMessagingHosts', 'host.sh.pid');
}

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
    // `exec` keeps the shell's process ID, so the one recorded is the host's
    writeFileSync(
        scriptPath,
        `#!/bin/bash\necho $$ > "${getHostPidPath(userDataDir)}"\n${HOST_COMMANDS[host]}\n`,
        { mode: 0o755 }
    );
    writeFileSync(
        path.join(hostsDir, `${HOST_NAME}.json`),
        JSON.stringify({
            name: HOST_NAME,
            description: 'sftools test host',
            path: scriptPath,
            type: 'stdio',
            allowed_origins: [`chrome-extension://${extensionId}/`],
        })
    );
}
