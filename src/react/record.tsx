import { createRoot } from 'react-dom/client';
import { AppProviders } from './AppProviders';
import { AuthExpirationHandler } from './AuthExpirationHandler';
import { RecordPage } from '../components/record/RecordPage';
import { initTheme } from '../lib/theme';
import { getPlatform } from '../platform';

// LADR: Initialize theme before rendering to prevent flash
initTheme();

/** The page only ever uses the connection its record came from. */
function RecordApp() {
    const connectionId = getPlatform().getLaunchParams().get('connectionId');

    return (
        <AppProviders fixedConnectionId={connectionId}>
            <AuthExpirationHandler />
            <RecordPage />
        </AppProviders>
    );
}

const rootElement = document.getElementById('root');
if (rootElement) {
    const root = createRoot(rootElement);
    root.render(<RecordApp />);
}
