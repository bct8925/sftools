// LADR: The one place that changes the saved Connections, for extension pages and the service
// worker. They are one array under one storage key, so every change rewrites all of them. A Web
// Lock, shared by everything on the extension's origin, runs the changes one at a time.

import type { SalesforceConnection } from '../types/salesforce';
import { getPlatform, storage } from '../platform';

const LOCK_NAME = 'sftools:connections';

/**
 * LADR: Read, change and save the Connections as one step.
 * `change` gets the saved list (undefined before the first save) and returns the new list, or
 * null to save nothing. It is synchronous so that no network call, and no second change
 * (which would deadlock), can happen while the lock is held.
 * @returns true when a new list was saved
 */
export async function changeConnections(
    change: (saved: SalesforceConnection[] | undefined) => SalesforceConnection[] | null
): Promise<boolean> {
    // LADR: VS Code Connections come from the sf CLI and can't be written
    if (!getPlatform().capabilities.manageConnections) return false;

    return navigator.locks.request(LOCK_NAME, async () => {
        const { connections } = await storage.get(['connections']);
        const changed = change(connections as SalesforceConnection[] | undefined);
        if (!changed) return false;

        await storage.set({ connections: changed });
        return true;
    });
}

/**
 * Change one saved Connection. `change` returns the new Connection, or null to leave it.
 * @returns the Connection as saved, or null when it isn't saved (removed)
 */
export async function changeConnection(
    connectionId: string,
    change: (saved: SalesforceConnection) => SalesforceConnection | null
): Promise<SalesforceConnection | null> {
    let result: SalesforceConnection | null = null;
    await changeConnections(connections => {
        const saved = connections?.find(c => c.id === connectionId);
        if (!saved) return null;

        const changed = change(saved);
        result = changed ?? saved;
        return changed && connections!.map(c => (c === saved ? changed : c));
    });
    return result;
}
