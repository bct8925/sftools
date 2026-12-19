/**
 * Live extension test: switching between two real orgs (SFTOOLS_LIVE=1)
 *
 * Test IDs: X-L-005
 * - X-L-005: Switching the connection in the header sends the next query to the other org
 *
 * Needs both orgs (SFTOOLS_LIVE_ORG and SFTOOLS_LIVE_ORG_2); skips when the second isn't
 * logged in. Read-only: queries the Organization record of each org.
 */

import { describe, it, expect } from 'vitest';
import type { Page } from 'playwright';
import { getExtensionContext, createPageObjects, openApp } from '../test-utils';
import type { LiveOrg } from '../live-org';

async function queryOrganizationId(page: Page): Promise<string> {
    const { queryTab } = createPageObjects(page);
    await queryTab.navigateTo();
    await queryTab.executeQuery('SELECT Id, Name FROM Organization');
    const status = await queryTab.getStatus();
    expect(status.type, status.text).toBe('success');
    return (await page.locator('[data-testid="query-results"] table tbody').textContent()) ?? '';
}

async function selectedLabel(page: Page): Promise<string> {
    return (
        (await page.locator('[data-testid="connection-selector-btn"]').textContent())?.trim() ?? ''
    );
}

describe('Extension live mode: switching orgs (X-L-005)', () => {
    it('X-L-005: switches between the two orgs', async ({ skip }) => {
        const { page, liveOrgs } = getExtensionContext();
        if (!liveOrgs?.second) skip('Second org not logged in (SFTOOLS_LIVE_ORG_2)');
        const { primary, second } = liveOrgs as { primary: LiveOrg; second: LiveOrg };
        const orgId15 = (org: LiveOrg) => org.orgId.substring(0, 15);

        await openApp();
        expect(await selectedLabel(page)).toBe(primary.label);
        const firstResult = await queryOrganizationId(page);
        expect(firstResult).toContain(orgId15(primary));

        // Switch through the header's connection dropdown
        await page.locator('[data-testid="connection-selector-btn"]').click();
        const dropdown = page.locator('[data-testid="connection-dropdown"]');
        await dropdown.waitFor({ state: 'visible' });
        await dropdown.getByRole('button', { name: second.label, exact: true }).click();
        await expect.poll(() => selectedLabel(page)).toBe(second.label);

        const secondResult = await queryOrganizationId(page);
        expect(secondResult).toContain(orgId15(second));
        expect(secondResult).not.toContain(orgId15(primary));

        // The switch is persisted: a fresh page opens on the second org
        await page.reload();
        await page.waitForSelector('[data-testid="home-screen"]');
        await expect.poll(() => selectedLabel(page)).toBe(second.label);
    });
});
