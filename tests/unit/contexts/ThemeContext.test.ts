/**
 * Tests for src/contexts/ThemeContext.tsx
 *
 * Test IDs: TC-U-001 through TC-U-006
 * - TC-U-001: useTheme throws when used outside ThemeProvider
 * - TC-U-002: Theme applied before the provider mounts is picked up
 * - TC-U-003: Storage change from another page updates theme and effectiveTheme
 * - TC-U-004: setTheme() updates theme and effectiveTheme
 * - TC-U-005: In VS Code, "system" follows the editor theme
 * - TC-U-006: Unsubscribes from theme changes on unmount
 */

import { createElement, type ReactNode } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

let ThemeProvider: typeof import('../../../src/contexts/ThemeContext').ThemeProvider;
let useTheme: typeof import('../../../src/contexts/ThemeContext').useTheme;
let themeModule: typeof import('../../../src/lib/theme');

describe('ThemeContext', () => {
    beforeEach(async () => {
        vi.stubGlobal(
            'matchMedia',
            vi.fn(() => ({
                matches: false, // OS prefers light
                addEventListener: vi.fn(),
                removeEventListener: vi.fn(),
            }))
        );

        // Reset modules so the current theme starts fresh
        vi.resetModules();
        const contextModule = await import('../../../src/contexts/ThemeContext');
        ThemeProvider = contextModule.ThemeProvider;
        useTheme = contextModule.useTheme;
        themeModule = await import('../../../src/lib/theme');
    });

    afterEach(() => {
        document.body.classList.remove('vscode-dark', 'vscode-light');
    });

    function wrapper({ children }: { children: ReactNode }) {
        return createElement(ThemeProvider, null, children);
    }

    /** Start the way the page entry points do: initTheme(), then render. */
    async function renderTheme(storedTheme: string) {
        chrome._setStorageData({ theme: storedTheme });
        await themeModule.initTheme();
        const rendered = renderHook(() => useTheme(), { wrapper });
        await act(async () => {});
        return rendered;
    }

    it('TC-U-001: useTheme throws when used outside ThemeProvider', () => {
        const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
        expect(() => renderHook(() => useTheme())).toThrow(
            'useTheme must be used within ThemeProvider'
        );
        spy.mockRestore();
    });

    it('TC-U-002: picks up the theme applied before the provider mounted', async () => {
        const { result } = await renderTheme('dark');

        expect(result.current.theme).toBe('dark');
        expect(result.current.effectiveTheme).toBe('dark');
    });

    it('TC-U-003: updates when the stored theme changes in another page', async () => {
        const { result } = await renderTheme('light');
        expect(result.current.theme).toBe('light');

        act(() => {
            chrome._triggerStorageChange(
                { theme: { oldValue: 'light', newValue: 'dark' } },
                'local'
            );
        });

        expect(result.current.theme).toBe('dark');
        expect(result.current.effectiveTheme).toBe('dark');
    });

    it('TC-U-004: setTheme() updates theme and effectiveTheme', async () => {
        const { result } = await renderTheme('light');

        await act(async () => {
            await result.current.setTheme('dark');
        });

        expect(result.current.theme).toBe('dark');
        expect(result.current.effectiveTheme).toBe('dark');
        expect(chrome._getStorageData().theme).toBe('dark');
    });

    it('TC-U-005: follows the VS Code theme when set to system', async () => {
        document.body.classList.add('vscode-light');
        const { result } = await renderTheme('system');
        expect(result.current.effectiveTheme).toBe('light');

        act(() => {
            document.body.classList.replace('vscode-light', 'vscode-dark');
        });

        await waitFor(() => expect(result.current.effectiveTheme).toBe('dark'));
        expect(result.current.theme).toBe('system');
    });

    it('TC-U-006: unsubscribes from theme changes on unmount', async () => {
        const unsubscribe = vi.fn();
        const spy = vi.spyOn(themeModule, 'onThemeChanged').mockReturnValue(unsubscribe);
        const { unmount } = await renderTheme('light');
        const subscriptions = spy.mock.calls.length;
        expect(subscriptions).toBeGreaterThan(0);

        unmount();

        expect(unsubscribe).toHaveBeenCalledTimes(subscriptions);
    });
});
