import { createRoot } from 'react-dom/client';
import { AppProviders } from './AppProviders';
import { AuthExpirationHandler } from './AuthExpirationHandler';
import { RecordPage } from '../components/record/RecordPage';
import { initTheme } from '../lib/theme';
import { getPlatform } from '../platform';

// Initialize theme before rendering to prevent flash
initTheme();

/**
 * Record page entry point - wraps RecordPage with providers.
 * The page only ever uses the connection its record came from.
 */
function RecordApp() {
    const connectionId = getPlatform().getLaunchParams().get('connectionId');

    return (
        <AppProviders fixedConnectionId={connectionId}>
            <AuthExpirationHandler />
            <RecordPage />
        </AppProviders>
    );
}

// Mount the React app
const rootElement = document.getElementById('root');
if (rootElement) {
    const root = createRoot(rootElement);
    root.render(<RecordApp />);
}
