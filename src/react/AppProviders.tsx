import type { ReactNode } from 'react';
import { ConnectionProvider } from '../contexts/ConnectionContext';
import { ThemeProvider } from '../contexts/ThemeContext';
import { ProxyProvider } from '../contexts/ProxyContext';
import { ToastProvider } from '../contexts/ToastContext';

interface AppProvidersProps {
    children: ReactNode;
    /** Set on a page that belongs to one connection (see ConnectionProvider) */
    fixedConnectionId?: string | null;
}

/**
 * Wrapper component that provides all app-level contexts.
 * Order matters: ConnectionProvider is outermost as other contexts may depend on it.
 */
export function AppProviders({ children, fixedConnectionId }: AppProvidersProps) {
    return (
        <ConnectionProvider fixedConnectionId={fixedConnectionId}>
            <ThemeProvider>
                <ProxyProvider>
                    <ToastProvider>{children}</ToastProvider>
                </ProxyProvider>
            </ThemeProvider>
        </ConnectionProvider>
    );
}
