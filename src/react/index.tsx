import { createRoot } from 'react-dom/client';
import { App } from './App';
import { initTheme } from '../lib/theme';
import { migrateFromSingleConnection, migrateCustomConnectedApp } from '../auth/auth';
import { migrateDescribeCache } from '../api/salesforce';

// LADR: Initialize theme before rendering to prevent flash
initTheme();

// LADR: Run data migrations for users upgrading from older versions
// These are idempotent and safe to run on every load
Promise.all([migrateFromSingleConnection(), migrateCustomConnectedApp(), migrateDescribeCache()])
    .catch(error => {
        console.error('Migration failed:', error);
    })
    .then(() => {
        // Mount the React app after migrations complete (even if some fail)
        const rootElement = document.getElementById('root');
        if (rootElement) {
            const root = createRoot(rootElement);
            root.render(<App />);
        }
    });
