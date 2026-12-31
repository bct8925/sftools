/**
 * Live extension tests: slow work and streams when the real proxy goes away (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-017 .. X-L-019
 * - X-L-017: A write that takes over 30 seconds finishes through the proxy and is sent once
 * - X-L-018: Turning the proxy off ends a running request at once and never sends it again
 * - X-L-019: Events and Debug Logs report a stopped proxy, and work again after a reconnect
 *
 * Changes in the primary org: one Account per slow write, named "sftools live <timestamp>", and
 * the debug setup of the current user. afterEach deletes what the test added.
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getExtensionContext, createPageObjects, openApp } from '../test-utils';
import type { LiveOrg } from '../live-org';
import {
    buildSlowInsert,
    deleteAccounts,
    deleteNewDebugRecords,
    getAccountIds,
    getDebugRecords,
    runApex,
    type DebugRecords,
} from '../../shared/live-org-api';
import { getHostPidPath } from './native-host';
import { isProxyConnected, recordDirectRequests, setStorage, setupColdStart } from './live-utils';

const LOGGING_CHANNEL = '/systemTopic/Logging';

describe('Extension live mode: proxy interruptions (X-L-017..019)', () => {
    let primary: LiveOrg;
    let direct: ReturnType<typeof recordDirectRequests>;
    let debugRecords: DebugRecords;
    let accountName: string;

    beforeEach(async () => {
        const { page, liveOrgs } = getExtensionContext();
        primary = liveOrgs!.primary;
        accountName = `sftools live ${Date.now()}`;
        debugRecords = await getDebugRecords(primary);
        page.on('dialog', dialog => void dialog.accept());
        await setupColdStart('real');
        await openApp();
        expect(await isProxyConnected()).toBe(true);
        direct = recordDirectRequests();
    });

    afterEach(async () => {
        direct.stop();
        await setStorage({ proxyEnabled: false, apexEditorSettings: {} });
        await deleteAccounts(primary, accountName);
        await deleteNewDebugRecords(primary, debugRecords);
    });

    it('X-L-017: finishes a write that takes over 30 seconds', async () => {
        // Setup
        const { apexTab } = createPageObjects(getExtensionContext().page);
        await apexTab.navigateTo();
        await apexTab.setCode(buildSlowInsert(accountName, 4));

        // Test
        const startedAt = Date.now();
        await apexTab.execute();
        const seconds = (Date.now() - startedAt) / 1000;

        // Asserts
        const status = await apexTab.getStatus();
        expect(status.type, status.text).toBe('success');
        expect(seconds).toBeGreaterThan(31);
        expect(await getAccountIds(primary, accountName)).toHaveLength(1);
        expect(direct.requests).toEqual([]);
    });

    it('X-L-018: ends a running request when the proxy is turned off', async () => {
        // Setup
        const { page } = getExtensionContext();
        const { apexTab, settingsTab } = createPageObjects(page);
        await apexTab.navigateTo();
        await apexTab.setCode(buildSlowInsert(accountName, 2));
        await apexTab.executeBtn.click();
        await page.waitForTimeout(3000);
        await settingsTab.navigateTo();

        // Test
        await settingsTab.proxyToggle.uncheck();
        const turnedOffAt = Date.now();
        await apexTab.navigateTo();
        await expect
            .poll(() => apexTab.getLogContent(), { timeout: 60000 })
            .toContain('The proxy disconnected before answering');
        const heldFor = Date.now() - turnedOffAt;

        // Asserts
        expect(heldFor).toBeLessThan(5000);
        // Salesforce already has the Apex and finishes it. A second copy would add an Account.
        await expect
            .poll(async () => (await getAccountIds(primary, accountName)).length, {
                timeout: 40000,
                interval: 2000,
            })
            .toBe(1);
        expect(direct.requests.filter(r => r.url.includes('executeAnonymous'))).toEqual([]);
    });

    it('X-L-019: reports a stopped proxy and streams again after a reconnect', async () => {
        // Setup: a debug run through the extension turns on logging for this user
        const { page, userDataDir } = getExtensionContext();
        const { apexTab, eventsTab, debugLogsTab, settingsTab } = createPageObjects(page);
        await setStorage({ apexEditorSettings: { debug: true } });
        await openApp();
        await apexTab.navigateTo();
        await apexTab.setCode("System.debug('sftools live');");
        await apexTab.execute();
        await eventsTab.navigateTo();
        await eventsTab.channelSelect.selectOption(LOGGING_CHANNEL);
        await eventsTab.subscribe();
        await expect.poll(() => eventsTab.getSystemMessageCount(), { timeout: 20000 }).toBe(1);
        await debugLogsTab.navigateTo();
        await debugLogsTab.startWatching();
        // Watching has no sign that the stream is open, so give the handshake time
        await page.waitForTimeout(5000);

        // One Apex run can write more than one log, so the checks below look for growth
        const makeLog = () => runApex(primary, "System.debug('sftools live');");
        const logCount = () => debugLogsTab.getLogCount();
        const eventCount = async () =>
            (await eventsTab.getEventCount()) - (await eventsTab.getSystemMessageCount());

        // Both stream
        await makeLog();
        await expect.poll(logCount, { timeout: 20000 }).toBeGreaterThan(0);
        await expect.poll(eventCount, { timeout: 20000 }).toBeGreaterThan(0);

        // Test: the proxy's process stops
        process.kill(Number(readFileSync(getHostPidPath(userDataDir), 'utf-8')));

        // Asserts
        await debugLogsTab.streamNotice.waitFor({ timeout: 10000 });
        expect(await debugLogsTab.streamNotice.textContent()).toContain('Proxy disconnected');
        expect(await debugLogsTab.isWatching()).toBe(true);
        const logsBeforeOutage = await logCount();

        // Test: a log made while the proxy is away, then a reconnect
        await makeLog();
        await settingsTab.navigateTo();
        await settingsTab.proxyToggle.uncheck();
        await settingsTab.proxyToggle.check();
        await expect.poll(isProxyConnected, { timeout: 10000 }).toBe(true);
        await debugLogsTab.navigateTo();

        // Asserts: Debug Logs catches up by itself, then is live again
        await debugLogsTab.streamNotice.waitFor({ state: 'hidden', timeout: 20000 });
        await expect.poll(logCount, { timeout: 20000 }).toBeGreaterThan(logsBeforeOutage);
        await page.waitForTimeout(3000);
        const logsAfterCatchUp = await logCount();
        await makeLog();
        await expect.poll(logCount, { timeout: 20000 }).toBeGreaterThan(logsAfterCatchUp);

        // The Events tile is disabled without the proxy, so this could not be checked earlier.
        // The stream ended, and starts again when the user subscribes again.
        await eventsTab.navigateTo();
        await eventsTab.waitForUnsubscribed();
        const eventsBefore = await eventCount();
        const messagesBefore = await eventsTab.getSystemMessageCount();
        await eventsTab.subscribe();
        await expect
            .poll(() => eventsTab.getSystemMessageCount(), { timeout: 20000 })
            .toBe(messagesBefore + 1);
        await makeLog();
        await expect.poll(eventCount, { timeout: 20000 }).toBeGreaterThan(eventsBefore);
    });
});
