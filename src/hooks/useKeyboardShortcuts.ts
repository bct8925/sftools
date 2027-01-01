import { useEffect } from 'react';
import { useConnection } from '../contexts/ConnectionContext';
import { useProxy } from '../contexts/ProxyContext';
import { matchShortcut, isEditableTarget } from '../lib/keyboard-shortcuts';
import type { FeatureId } from '../react/TabNavigation';
import { getPlatform } from '../platform';

interface UseKeyboardShortcutsOptions {
    navigateToFeature: (featureId: FeatureId | 'settings') => void;
    navigateHome: () => void;
}

export function useKeyboardShortcuts({
    navigateToFeature,
    navigateHome,
}: UseKeyboardShortcutsOptions): void {
    const { isAuthenticated, activeConnection } = useConnection();
    const { isConnected: isProxyConnected } = useProxy();

    useEffect(() => {
        function handleKeyDown(e: KeyboardEvent): void {
            if (isEditableTarget(e.target)) return;

            const binding = matchShortcut(e);
            if (!binding) return;

            if (binding.requiresAuth && !isAuthenticated) return;
            if (binding.requiresProxy && !isProxyConnected) return;

            e.preventDefault();
            e.stopPropagation();

            if (binding.target === 'home') {
                navigateHome();
            } else if (binding.target === 'open-org') {
                if (!activeConnection?.instanceUrl) return;
                getPlatform().openExternal(activeConnection.instanceUrl);
            } else {
                navigateToFeature(binding.target);
            }
        }

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isAuthenticated, isProxyConnected, activeConnection, navigateToFeature, navigateHome]);
}
