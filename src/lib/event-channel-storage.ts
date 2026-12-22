// Last channel used in the Events tab, one storage key per connection.
// removeConnection() in auth.ts deletes the key along with the connection.

import { storage } from '../platform';

const EVENT_CHANNEL_PREFIX = 'eventChannel_';

/**
 * Get the storage key for a connection's saved event channel
 */
export function getEventChannelKey(connectionId: string): string {
    return `${EVENT_CHANNEL_PREFIX}${connectionId}`;
}

/**
 * Get the channel last used for a connection, or '' if there is none
 */
export async function getSavedEventChannel(connectionId: string): Promise<string> {
    const key = getEventChannelKey(connectionId);
    const data = await storage.get([key]);
    return (data[key] as string | undefined) ?? '';
}

/**
 * Save the channel last used for a connection
 */
export async function saveEventChannel(connectionId: string, channel: string): Promise<void> {
    await storage.set({ [getEventChannelKey(connectionId)]: channel });
}
