// LADR: The last Channel picked in Events, one storage key per Connection, so that saving one can't
// overwrite another. removeConnection() in auth.ts deletes the key along with the connection.

import { storage } from '../platform';

const EVENT_CHANNEL_PREFIX = 'eventChannel_';

export function getEventChannelKey(connectionId: string): string {
    return `${EVENT_CHANNEL_PREFIX}${connectionId}`;
}

/** '' when nothing is saved */
export async function getSavedEventChannel(connectionId: string): Promise<string> {
    const key = getEventChannelKey(connectionId);
    const data = await storage.get([key]);
    return (data[key] as string | undefined) ?? '';
}

export async function saveEventChannel(connectionId: string, channel: string): Promise<void> {
    await storage.set({ [getEventChannelKey(connectionId)]: channel });
}
