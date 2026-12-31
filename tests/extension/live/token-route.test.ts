/**
 * Live extension tests: how token requests travel when the real proxy can't reach Salesforce or
 * starts late (SFTOOLS_LIVE=1)
 *
 * The codes and tokens are fake, so nothing is authorized. Salesforce's refusal shows that a
 * request arrived.
 *
 * Test IDs: X-L-040 .. X-L-044
 * - X-L-040: A DPoP sign-in code goes directly when the proxy can't reach Salesforce
 * - X-L-041: A Bearer sign-in code does too
 * - X-L-042: A Bearer renewal does too
 * - X-L-043: A Legacy sign-in and renewal are never sent directly
 * - X-L-044: A Legacy sign-in waits for a proxy that is still starting
 *
 * Changes in the org: none.
 */

import { existsSync } from 'node:fs';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { Response } from 'playwright';
import type { SessionType } from '../../../src/types/salesforce';
import { getExtensionContext, createPageObjects, extensionUrl, openApp } from '../test-utils';
import { getBlockedLogPath } from './native-host';
import {
    getStorage,
    isProxyConnected,
    recordDirectRequests,
    setStorage,
    setupColdStart,
    stopServiceWorker,
} from './live-utils';

const TOKEN_PATH = '/services/oauth2/token';

describe('Extension live mode: token request routes (X-L-040..044)', () => {
    let instanceUrl: string;
    let connections: unknown;
    let direct: ReturnType<typeof recordDirectRequests>;

    beforeEach(async () => {
        instanceUrl = getExtensionContext().liveOrgs!.primary.instanceUrl;
        connections = await getStorage('connections');
        await setStorage({ connections: [] });
        direct = recordDirectRequests();
    });

    afterEach(async () => {
        direct.stop();
        await setStorage({ connections, proxyEnabled: false });
    });

    function getDirectTokenRequests() {
        return direct.requests.filter(request => request.url.endsWith(TOKEN_PATH));
    }

    async function startBlockedProxy(): Promise<void> {
        await setupColdStart('blocked');
        await openApp();
        await expect.poll(isProxyConnected, { timeout: 15000 }).toBe(true);
    }

    /** Open the callback page as Salesforce does after a sign-in; returns the error it shows */
    async function finishSignIn(sessionType: SessionType): Promise<string> {
        const { page } = getExtensionContext();
        const state = 'live-token-route';
        await setStorage({
            pendingAuth: {
                loginDomain: instanceUrl,
                clientId: null,
                connectionId: null,
                state,
                codeVerifier: 'a'.repeat(64),
                sessionType,
                createdAt: Date.now(),
            },
        });
        const params = new URLSearchParams({ code: 'fake-code', state });
        await page.goto(extensionUrl(`dist/pages/callback/callback.html?${params}`));
        const error = page.locator('#status .error');
        await error.waitFor({ timeout: 40000 });
        return error.innerText();
    }

    /** Open sftools with an expired fake session, and wait until it gives up renewing it */
    async function openExpiredSession(sessionType: SessionType): Promise<void> {
        const { page } = getExtensionContext();
        await setStorage({
            connections: [
                {
                    id: 'live-fake',
                    label: 'Fake session',
                    instanceUrl,
                    loginDomain: instanceUrl,
                    accessToken: 'fake-access-token',
                    refreshToken: 'fake-refresh-token',
                    tokenType: 'Bearer',
                    sessionType,
                    clientId: null,
                    createdAt: Date.now(),
                    lastUsedAt: Date.now(),
                },
            ],
        });
        await openApp();
        await page.getByText('Authorization Lost').waitFor({ timeout: 40000 });
    }

    it.each([
        { id: 'X-L-040', sessionType: 'DPoP' },
        { id: 'X-L-041', sessionType: 'Bearer' },
    ] as const)('$id: sends a $sessionType sign-in code directly', async ({ sessionType }) => {
        // Setup
        await startBlockedProxy();

        // Test
        const error = await finishSignIn(sessionType);

        // Asserts
        expect(error).toContain('invalid authorization code');
        expect(getDirectTokenRequests().length).toBeGreaterThan(0);
    });

    it('X-L-042: sends a Bearer renewal directly', async () => {
        // Setup
        const { context } = getExtensionContext();
        const answers: number[] = [];
        const onResponse = (response: Response) => {
            if (response.url().endsWith(TOKEN_PATH)) answers.push(response.status());
        };
        await startBlockedProxy();
        context.on('response', onResponse);

        // Test
        try {
            await openExpiredSession('Bearer');
        } finally {
            context.off('response', onResponse);
        }

        // Asserts
        expect(answers).toContain(400);
    });

    it('X-L-043: never sends a Legacy sign-in or renewal directly', async () => {
        // Setup
        const { userDataDir } = getExtensionContext();
        await startBlockedProxy();

        // Test
        const error = await finishSignIn('Legacy');
        await openExpiredSession('Legacy');

        // Asserts
        expect(error).toContain('Token exchange failed');
        expect(existsSync(getBlockedLogPath(userDataDir))).toBe(true);
        expect(getDirectTokenRequests()).toEqual([]);
    });

    it('X-L-044: a Legacy sign-in waits for a proxy that is still starting', async () => {
        // Setup
        const { page } = getExtensionContext();
        const { settingsTab } = createPageObjects(page);
        await setupColdStart('slow');
        await openApp();
        await settingsTab.navigateTo();
        await settingsTab.openAddConnectionForm();
        await page
            .locator('select', { has: page.locator('option[value="custom"]') })
            .selectOption('custom');
        await page.getByPlaceholder('https://mycompany.my.salesforce.com').fill(instanceUrl);
        await settingsTab.addSessionTypeSelect.selectOption('Legacy');
        // Keep the sign-in tab closed: only the address it would open matters
        await page.evaluate(() => {
            chrome.tabs.create = ((options: chrome.tabs.CreateProperties) => {
                document.body.dataset.openedUrl = options.url;
                return Promise.resolve({});
            }) as unknown as typeof chrome.tabs.create;
        });
        await stopServiceWorker();

        // Test
        await page.getByRole('button', { name: 'Authorize', exact: true }).click();
        await page.locator('body[data-opened-url]').waitFor({ timeout: 15000 });

        // Asserts
        const openedUrl = await page.locator('body').getAttribute('data-opened-url');
        // Without the proxy, Legacy uses the implicit flow ("token")
        expect(new URL(openedUrl!).searchParams.get('response_type')).toBe('code');
    });
});
