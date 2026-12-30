/**
 * Data Import Tab Frontend Tests
 *
 * Test IDs: DI-F-001 through DI-F-005
 * - DI-F-001: Tab renders when navigated to from home screen
 * - DI-F-002: Tab accessible via keyboard shortcut Alt+6
 * - DI-F-003: Operation & Object section is visible with operation selector defaulting to insert
 * - DI-F-004: CSV upload section is visible with browse button
 * - DI-F-005: Import button is disabled before object and CSV selection
 * - DI-F-006: Execute button label reflects the selected operation
 * - DI-F-007: A later Bulk Job fails: partly complete, finished results downloadable
 */

import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    getBrowserContext,
    MockRouter,
} from '../../test-utils';

describe('Data Import Tab', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onDescribe('Account', [
            { name: 'Name', label: 'Account Name', type: 'string', createable: true },
        ]);
        // Provide a minimal global describe so the tab doesn't error on mount
        router.onGlobalDescribe([
            {
                name: 'Account',
                label: 'Account',
                createable: true,
                updateable: true,
                deletable: true,
            },
            {
                name: 'Contact',
                label: 'Contact',
                createable: true,
                updateable: true,
                deletable: true,
            },
        ]);
        await setupMocks(router);
    });

    it('DI-F-001: Tab renders when navigated to from home screen', async () => {
        const { page } = getTestContext();
        const { dataImportTab } = createPageObjects(page);

        await navigateToExtension();
        await dataImportTab.navigateTo();

        expect(await dataImportTab.tabContent.isVisible()).toBe(true);
    });

    it('DI-F-002: Tab accessible via keyboard shortcut Alt+6', async () => {
        const { page } = getTestContext();

        await navigateToExtension();
        await page.keyboard.press('Alt+6');

        await page
            .locator('[data-testid="tab-content-data-import"]')
            .waitFor({ state: 'visible', timeout: 3000 });
        expect(await page.locator('[data-testid="tab-content-data-import"]').isVisible()).toBe(
            true
        );
    });

    it('DI-F-003: Operation section is visible with operation selector defaulting to insert', async () => {
        const { page } = getTestContext();
        const { dataImportTab } = createPageObjects(page);

        await navigateToExtension();
        await dataImportTab.navigateTo();

        expect(await dataImportTab.operationSection.isVisible()).toBe(true);
        expect(await dataImportTab.operationSelect.isVisible()).toBe(true);
        expect(await dataImportTab.getSelectedOperation()).toBe('insert');
    });

    it('DI-F-004: CSV upload section is visible with browse button', async () => {
        const { page } = getTestContext();
        const { dataImportTab } = createPageObjects(page);

        await navigateToExtension();
        await dataImportTab.navigateTo();

        expect(await dataImportTab.csvSection.isVisible()).toBe(true);
        expect(await dataImportTab.browseBtn.isVisible()).toBe(true);
    });

    it('DI-F-005: Import button is disabled before object and CSV selection', async () => {
        const { page } = getTestContext();
        const { dataImportTab } = createPageObjects(page);

        await navigateToExtension();
        await dataImportTab.navigateTo();

        expect(await dataImportTab.isExecuteButtonDisabled()).toBe(true);
    });

    it('DI-F-006: Execute button label reflects the selected operation', async () => {
        const { page } = getTestContext();
        const { dataImportTab } = createPageObjects(page);

        await navigateToExtension();
        await dataImportTab.navigateTo();

        // Defaults to insert
        expect(await dataImportTab.getExecuteButtonText()).toBe('Insert');

        await dataImportTab.selectOperation('delete');
        expect(await dataImportTab.getExecuteButtonText()).toBe('Delete');

        await dataImportTab.selectOperation('upsert');
        expect(await dataImportTab.getExecuteButtonText()).toBe('Upsert');
    });

    it('DI-F-007: reports a partly complete Data Import and keeps finished results', async () => {
        const { page } = getTestContext();
        const { dataImportTab } = createPageObjects(page);
        await mockBulkIngestWithFailingSecondJob();
        page.on('dialog', dialog => void dialog.accept());

        await navigateToExtension();
        await dataImportTab.navigateTo();
        await dataImportTab.selectObject('Account');
        // 201 rows at a Job Size of 200 makes two Bulk Jobs
        const names = Array.from({ length: 201 }, (_, i) => `Account ${i + 1}`);
        await dataImportTab.uploadCsv(['Name', ...names].join('\n'));
        await dataImportTab.setJobSize(200);
        await dataImportTab.executeBtn.click();
        await dataImportTab.results.waitFor({ state: 'visible', timeout: 15000 });

        const summary = await dataImportTab.results.innerText();
        expect(summary).toContain('Data Import partly complete: 1 of 2 Bulk Jobs finished');
        expect(summary).toContain('Bulk Job 2 of 2 failed: InvalidBatch');
        expect(summary).toContain('200 succeeded');
        expect(summary).toContain('1 unprocessed');

        const downloading = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download Success (200)' }).click();
        expect((await downloading).suggestedFilename()).toBe('Account_success.csv');
    });
});

/** Stands in for the Bulk API: job 1 completes, job 2 fails with its rows unprocessed */
async function mockBulkIngestWithFailingSecondJob(): Promise<void> {
    const uploads: string[] = [];
    let jobCount = 0;

    await getBrowserContext().route(/\/jobs\/ingest/, async route => {
        const request = route.request();
        const path = new URL(request.url()).pathname;
        const jobNumber = Number(path.match(/ingest\/job(\d)/)?.[1] ?? 0);
        const csv = (body: string) => route.fulfill({ contentType: 'text/csv', body });
        const job = (id: number, state: string) =>
            route.fulfill({
                json: {
                    id: `job${id}`,
                    state,
                    contentUrl: `services/data/v62.0/jobs/ingest/job${id}/batches`,
                    errorMessage: state === 'Failed' ? 'InvalidBatch' : undefined,
                },
            });
        const rows = uploads[jobNumber - 1]?.split('\n').slice(1) ?? [];
        const isFailing = jobNumber === 2;

        if (request.method() === 'POST') return job(++jobCount, 'Open');
        if (request.method() === 'PUT') {
            uploads[jobNumber - 1] = request.postData() ?? '';
            return route.fulfill({ status: 201, body: '' });
        }
        if (request.method() === 'PATCH') return job(jobNumber, 'UploadComplete');
        if (path.endsWith('successfulResults')) {
            return csv(isFailing ? '' : ['sf__Id,Name', ...rows.map(r => `001,${r}`)].join('\n'));
        }
        if (path.endsWith('failedResults')) return csv('');
        if (path.endsWith('unprocessedrecords')) return csv(isFailing ? uploads[1] : '');
        return job(jobNumber, isFailing ? 'Failed' : 'JobComplete');
    });
}
