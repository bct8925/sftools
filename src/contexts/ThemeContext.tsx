import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { getEffectiveTheme, getTheme, onThemeChange, setTheme } from '../lib/theme';

type ThemeValue = 'light' | 'dark' | 'system';

interface ThemeContextType {
    theme: ThemeValue;
    effectiveTheme: 'light' | 'dark';
    setTheme: (theme: ThemeValue) => Promise<void>;
}

const ThemeContext = createContext<ThemeContextType | null>(null);

interface ThemeProviderProps {
    children: ReactNode;
}

/**
 * Mirrors the theme applied by lib/theme. The page entry point calls initTheme().
 */
export function ThemeProvider({ children }: ThemeProviderProps) {
    const theme = useSyncExternalStore(onThemeChange, getTheme);
    const effectiveTheme = useSyncExternalStore(onThemeChange, getEffectiveTheme);

    // Memoize context value to prevent unnecessary re-renders
    const value = useMemo<ThemeContextType>(
        () => ({ theme, effectiveTheme, setTheme }),
        [theme, effectiveTheme]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
    const context = useContext(ThemeContext);
    if (!context) {
        throw new Error('useTheme must be used within ThemeProvider');
    }
    return context;
}
