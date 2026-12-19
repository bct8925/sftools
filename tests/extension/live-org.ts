/**
 * Live mode for the extension suite (SFTOOLS_LIVE=1).
 *
 * Reads real connections for one or two orgs from the Salesforce CLI and prepares a copy of the
 * unpacked extension whose manifest grants the optional Salesforce host permissions up front.
 *
 * Why the manifest copy: the extension calls Salesforce from its service worker, which skips CORS
 * only once the user has granted the optional host access (src/lib/host-access.ts). Chrome asks for
 * that in a permission bubble Playwright can't answer, so live mode installs the extension with
 * those hosts already granted: the same state as a user who clicked "Allow". Everything else
 * (manifest key, so the extension ID; dist/ via a symlink) is the real build.
 */

import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getOrgAuth } from '../../scripts/lib/sf-org-auth.js';

export interface LiveOrg {
    alias: string;
    /** Label stored on the connection, shown in the header's connection selector */
    label: string;
    accessToken: string;
    instanceUrl: string;
    orgId: string;
}

export const LIVE = process.env.SFTOOLS_LIVE === '1';

/** Primary org alias (SFTOOLS_LIVE_ORG, default sftools-test) */
export const PRIMARY_ALIAS = process.env.SFTOOLS_LIVE_ORG || 'sftools-test';
/** Second org alias for org-switching (SFTOOLS_LIVE_ORG_2, default sftools-test-2; "" disables) */
export const SECOND_ALIAS = process.env.SFTOOLS_LIVE_ORG_2 ?? 'sftools-test-2';

function toLiveOrg(alias: string): LiveOrg {
    const auth = getOrgAuth(alias);
    return {
        alias,
        // My Domain name, e.g. "acme-dev-ed" from https://acme-dev-ed.develop.my.salesforce.com
        label: new URL(auth.instanceUrl).hostname.split('.')[0],
        accessToken: auth.accessToken,
        instanceUrl: auth.instanceUrl,
        orgId: auth.orgId,
    };
}

/**
 * The primary org (required) and the second org (null when not configured or not logged in).
 */
export function getLiveOrgs(): { primary: LiveOrg; second: LiveOrg | null } {
    const primary = toLiveOrg(PRIMARY_ALIAS);
    let second: LiveOrg | null = null;
    if (SECOND_ALIAS && SECOND_ALIAS !== PRIMARY_ALIAS) {
        try {
            second = toLiveOrg(SECOND_ALIAS);
        } catch (error) {
            console.warn(
                `[live] Second org "${SECOND_ALIAS}" unavailable; org-switch test will skip. ${(error as Error).message.split('\n')[0]}`
            );
        }
    }
    return { primary, second };
}

/**
 * Copy of the unpacked extension with optional_host_permissions moved to host_permissions.
 * Returns the directory and a cleanup function.
 */
export function prepareLiveExtensionDir(projectRoot = process.cwd()): {
    dir: string;
    cleanup: () => void;
} {
    const manifest = JSON.parse(readFileSync(path.join(projectRoot, 'manifest.json'), 'utf-8'));
    manifest.host_permissions = [
        ...(manifest.host_permissions ?? []),
        ...(manifest.optional_host_permissions ?? []),
    ];
    delete manifest.optional_host_permissions;

    const dir = mkdtempSync(path.join(tmpdir(), 'sftools-live-ext-'));
    writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 4));
    symlinkSync(path.join(projectRoot, 'dist'), path.join(dir, 'dist'), 'dir');
    return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** Connection objects as the extension stores them in chrome.storage.local */
export function toStoredConnections(orgs: LiveOrg[]): Record<string, unknown>[] {
    const now = Date.now();
    return orgs.map((org, index) => ({
        id: `live-${org.alias}`,
        label: org.label,
        instanceUrl: org.instanceUrl,
        loginDomain: 'https://login.salesforce.com',
        accessToken: org.accessToken,
        refreshToken: null,
        tokenType: 'Bearer',
        clientId: null,
        createdAt: now,
        // The most recently used connection is the active one: the first org wins
        lastUsedAt: now - index * 1000,
    }));
}
