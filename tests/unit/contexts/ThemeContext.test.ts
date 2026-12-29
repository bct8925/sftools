/**
 * Tests for src/contexts/ThemeContext.tsx
 *
 * Test IDs: TC-U-001 through TC-U-004
 * - TC-U-001: Theme changed in another page updates theme and effectiveTheme
 * - TC-U-002: setTheme() updates theme and effectiveTheme
 * - TC-U-003: System preference change updates effectiveTheme
 * - TC-U-004: VS Code theme change updates effectiveTheme while on System
 */

import { createElement, type ReactNode } from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

let ThemeProvider: typeof import('../../../src/contexts/ThemeContext').ThemeProvider;
let useTheme: typeof import('../../../src/contexts/ThemeContext').useTheme;
let initTheme: typeof import('../../../src/lib/theme').initTheme;

describe('ThemeContext', () => {
    let prefersDark: boolean;
    let mediaQueryListeners: (() => void)[];

    beforeEach(async () => {
        prefersDark = false;
        mediaQueryListeners = [];
        vi.stubGlobal(
            'matchMedia',
            vi.fn(() => ({
                matches: prefersDark,
                addEventListener: (_event: string, listener: () => void) =>
                    mediaQueryListeners.push(listener),
                removeEventListener: vi.fn(),
            }))
        );

        // Reset modules so the applied theme starts fresh
        vi.resetModules();
        chrome._resetListeners();
        ({ ThemeProvider, useTheme } = await import('../../../src/contexts/ThemeContext'));
        ({ initTheme } = await import('../../../src/lib/theme'));
    });

    // matchMedia stays stubbed: observers from earlier initTheme() calls still use it
    afterEach(() => {
        document.body.className = '';
    });

    function wrapper({ children }: { children: ReactNode }) {
        return createElement(ThemeProvider, null, children);
    }

    async function renderTheme(storedTheme: string) {
        chrome._setStorageData({ theme: storedTheme });
        await initTheme();
        const { result } = renderHook(() => useTheme(), { wrapper });
        await act(async () => {});
        return result;
    }

    it('TC-U-001: follows a theme change made in another page', async () => {
        // Setup
        const result = await renderTheme('light');
        expect(result.current).toMatchObject({ theme: 'light', effectiveTheme: 'light' });

        // Test
        act(() => {
            chrome._triggerStorageChange({ theme: { oldValue: 'light', newValue: 'dark' } });
        });

        // Asserts
        expect(result.current).toMatchObject({ theme: 'dark', effectiveTheme: 'dark' });
    });

    it('TC-U-002: setTheme() updates theme and effectiveTheme', async () => {
        // Setup
        const result = await renderTheme('light');

        // Test
        await act(() => result.current.setTheme('dark'));

        // Asserts
        expect(result.current).toMatchObject({ theme: 'dark', effectiveTheme: 'dark' });
    });

    it('TC-U-003: follows the system preference while on System', async () => {
        // Setup
        const result = await renderTheme('system');
        expect(result.current.effectiveTheme).toBe('light');

        // Test
        prefersDark = true;
        await act(async () => mediaQueryListeners.forEach(listener => listener()));

        // Asserts
        await waitFor(() => expect(result.current.effectiveTheme).toBe('dark'));
        expect(result.current.theme).toBe('system');
    });

    it('TC-U-004: follows the VS Code theme while on System', async () => {
        // Setup
        document.body.className = 'vscode-light';
        const result = await renderTheme('system');
        expect(result.current.effectiveTheme).toBe('light');

        // Test
        await act(async () => {
            document.body.className = 'vscode-dark';
        });

        // Asserts
        await waitFor(() => expect(result.current.effectiveTheme).toBe('dark'));
        expect(result.current.theme).toBe('system');
    });
});
