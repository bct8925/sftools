/**
 * Starts a real VS Code window with the built extension, and answers its dialogs.
 *
 * VS Code runs with a throwaway profile and workspace, so the developer's own VS Code and sf CLI
 * default org are not touched. `window.dialogStyle: custom` makes VS Code draw its dialogs inside
 * the window. Playwright can't click the operating system's own dialogs.
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { _electron, type ElectronApplication, type Frame, type Page } from 'playwright';
import { expect } from 'vitest';

const EXTENSION_ROOT = path.resolve('vscode');

export interface VsCodeWindow {
    window: Page;
    close(): Promise<void>;
}

function writeJson(filePath: string, content: unknown): void {
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(content));
}

export async function openVsCode(defaultOrgUsername: string): Promise<VsCodeWindow> {
    const { downloadAndUnzipVSCode } = createRequire(path.join(EXTENSION_ROOT, 'package.json'))(
        '@vscode/test-electron'
    );
    const executablePath: string = await downloadAndUnzipVSCode({
        version: process.env.VSCODE_TEST_VERSION || 'stable',
        cachePath: path.join(EXTENSION_ROOT, '.vscode-test'),
    });

    const scratch = mkdtempSync(path.join(tmpdir(), 'sftools-vscode-ui-'));
    const workspace = path.join(scratch, 'workspace');
    const userData = path.join(scratch, 'user-data');
    // A Salesforce project, so a switched default org is saved here and not in the global config
    writeJson(path.join(workspace, 'sfdx-project.json'), {
        packageDirectories: [{ path: 'force-app', default: true }],
    });
    writeJson(path.join(workspace, '.sf', 'config.json'), { 'target-org': defaultOrgUsername });
    writeJson(path.join(userData, 'User', 'settings.json'), {
        'window.dialogStyle': 'custom',
        'update.mode': 'none',
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'telemetry.telemetryLevel': 'off',
        'chat.disableAIFeatures': true,
        'workbench.startupEditor': 'none',
    });

    let app: ElectronApplication | undefined;
    const close = async () => {
        await app?.close();
        rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    };
    try {
        app = await _electron.launch({
            executablePath,
            args: [
                workspace,
                `--extensionDevelopmentPath=${EXTENSION_ROOT}`,
                `--user-data-dir=${userData}`,
                `--extensions-dir=${path.join(scratch, 'extensions')}`,
                '--disable-extensions',
                '--disable-workspace-trust',
                '--skip-welcome',
                '--skip-release-notes',
                '--disable-gpu',
                '--no-sandbox',
            ],
        });
        const window = await app.firstWindow();
        await window.locator('.monaco-workbench').waitFor({ timeout: 30000 });
        return { window, close };
    } catch (error) {
        await close();
        throw error;
    }
}

async function runCommand(window: Page, title: string): Promise<void> {
    await window.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
    await window.keyboard.type(title);
    await window.locator('.quick-input-list').getByText(title, { exact: true }).first().click();
}

/** Open a tool from the command palette; returns the frame that holds its page */
export async function openTool(window: Page, command: string, testId: string): Promise<Page> {
    // A tool left open by an earlier test would be found instead of the new one
    await runCommand(window, 'View: Close All Editors');
    await expect.poll(() => window.locator('.tabs-container .tab').count()).toBe(0);
    await runCommand(window, `sftools: ${command}`);

    const findFrame = async (): Promise<Frame | undefined> => {
        for (const frame of window.frames()) {
            const element = frame.locator(`[data-testid="${testId}"]`);
            if (await element.isVisible().catch(() => false)) return frame;
        }
        return undefined;
    };
    for (let attempt = 0; attempt < 60; attempt++) {
        const frame = await findFrame();
        // The page objects only use what Page and Frame share
        if (frame) return frame as unknown as Page;
        await window.waitForTimeout(500);
    }
    throw new Error(`The ${command} tool did not open`);
}

/** Wait for a VS Code dialog, click one of its buttons, and return its text */
export async function answerDialog(window: Page, button: 'OK' | 'Cancel'): Promise<string> {
    const dialog = window.locator('.monaco-dialog-box');
    await dialog.waitFor({ timeout: 15000 });
    const text = await dialog.innerText();
    await dialog.getByRole('button', { name: button, exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    return text;
}
