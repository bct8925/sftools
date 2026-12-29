/**
 * Live extension tests: starting and finishing a sign-in without the proxy (SFTOOLS_LIVE=1)
 *
 * No password is typed and nothing is authorized: the tests stop at Salesforce's login page.
 *
 * Test IDs: X-L-011 .. X-L-013
 * - X-L-011: With usable site access, a DPoP sign-in opens the login page with the code flow
 * - X-L-012: With site access granted but blocked, the Legacy offer opens the implicit flow
 *   (the block is simulated: requests from the extension to the token endpoint are aborted,
 *   which is what a runtime_blocked_hosts policy does to them)
 * - X-L-013: The callback page saves a connection from a real token, without waiting for a
 *   proxy status that page never looks up
 *
 * Changes in the org: none.
 */

import { describe, it, expect } from 'vitest';
import type { Page } from 'playwright';
import { getExtensionContext, createPageObjects, extensionUrl, openApp } from '../test-utils';
import { getStorage, setStorage } from './live-utils';

const LOGIN_DOMAIN = 'https://login.salesforce.com';

/** Add a DPoP connection in Settings; returns the sign-in tab and its /authorize parameters */
async function startSignIn(): Promise<{ signInPage: Page; params: URLSearchParams }> {
    const { page, context } = getExtensionContext();
    const { settingsTab } = createPageObjects(page);
    await openApp();
    await settingsTab.navigateTo();
    await settingsTab.openAddConnectionForm();
    await page
        .locator('select', { has: page.locator(`option[value="${LOGIN_DOMAIN}"]`) })
        .selectOption(LOGIN_DOMAIN);
    await settingsTab.addSessionTypeSelect.selectOption('DPoP');

    // Salesforce redirects /authorize before Playwright attaches to the new tab, so its URL is
    // read where the page opens the tab
    await page.evaluate(() => {
        const createTab = chrome.tabs.create.bind(chrome.tabs);
        chrome.tabs.create = ((options: chrome.tabs.CreateProperties) => {
            document.body.dataset.openedUrl = options.url;
            return createTab(options);
        }) as typeof chrome.tabs.create;
    });

    const [signInPage] = await Promise.all([
        context.waitForEvent('page', { timeout: 20000 }),
        page.getByRole('button', { name: 'Authorize', exact: true }).click(),
    ]);
    const authorizeUrl = await page.locator('body').getAttribute('data-opened-url');
    return { signInPage, params: new URL(authorizeUrl!).searchParams };
}

describe('Extension live mode: sign-in without the proxy (X-L-011..013)', () => {
    it('X-L-011: opens the login page with the code flow and DPoP', async () => {
        // Setup
        const { page } = getExtensionContext();
        const dialogs: string[] = [];
        page.on('dialog', dialog => {
            dialogs.push(dialog.message());
            return dialog.dismiss();
        });

        // Test
        const { signInPage, params } = await startSignIn();

        // Asserts
        await signInPage.locator('#username').waitFor({ state: 'visible', timeout: 20000 });
        expect(dialogs).toEqual([]);
        expect(params.get('response_type')).toBe('code');
        expect(params.get('code_challenge')).toBeTruthy();
        expect(params.get('dpop_jkt')).toBeTruthy();
        expect((await getStorage<{ sessionType: string }>('pendingAuth'))?.sessionType).toBe(
            'DPoP'
        );
        await signInPage.close();
    });

    it('X-L-012: offers a Legacy sign-in when site access is blocked', async () => {
        // Setup
        const { page, context } = getExtensionContext();
        await context.route('**/services/oauth2/token', route => route.abort('blockedbyclient'));
        const dialogs: string[] = [];
        page.on('dialog', dialog => {
            dialogs.push(dialog.message());
            return dialog.accept();
        });

        // Test
        const { signInPage, params } = await startSignIn();

        // Asserts
        await signInPage.locator('#username').waitFor({ state: 'visible', timeout: 20000 });
        expect(dialogs).toHaveLength(1);
        expect(dialogs[0]).toContain('Sign in with a Legacy session instead?');
        expect(params.get('response_type')).toBe('token');
        expect((await getStorage<{ sessionType: string }>('pendingAuth'))?.sessionType).toBe(
            'Legacy'
        );
        await signInPage.close();
    });

    it('X-L-013: the callback page saves the connection without delay', async () => {
        // Setup
        const { page, liveOrgs } = getExtensionContext();
        const { accessToken, instanceUrl } = liveOrgs!.primary;
        const connections = await getStorage('connections');
        const state = 'live-callback-test';
        await setStorage({
            connections: [],
            pendingAuth: {
                loginDomain: null,
                clientId: null,
                connectionId: null,
                state,
                sessionType: 'Legacy',
                createdAt: Date.now(),
            },
        });
        const params = new URLSearchParams({
            access_token: accessToken,
            instance_url: instanceUrl,
            state,
        });

        // Test
        const [userInfoRequest] = await Promise.all([
            page.context().waitForEvent('request', {
                predicate: request => request.url().endsWith('/services/oauth2/userinfo'),
                timeout: 20000,
            }),
            page.goto(extensionUrl(`dist/pages/callback/callback.html#${params}`)),
        ]);
        const openedAt = await page.evaluate(() => performance.timeOrigin);
        // Playwright fills in startTime only once the response arrives
        await userInfoRequest.response();
        const heldFor = userInfoRequest.timing().startTime - openedAt;

        // Asserts
        await expect
            .poll(() => getStorage<unknown[]>('connections'), { timeout: 10000 })
            .toHaveLength(1);
        const [saved] =
            (await getStorage<{ label: string; sessionType: string }[]>('connections'))!;
        // A new connection is labeled with the username from the org's userinfo endpoint
        expect(saved.label).toContain('@');
        expect(saved.sessionType).toBe('Legacy');
        expect(heldFor).toBeGreaterThan(0);
        expect(heldFor).toBeLessThan(1500);
        await setStorage({ connections });
    });
});
