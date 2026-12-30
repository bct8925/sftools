// Makes the Chrome storage mock behave like the real one under overlap: get and set take a
// turn of the event loop, and each caller gets its own copy of the stored values.

import { vi } from 'vitest';
import { chromeMock } from './chrome';

const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));

export function interleaveStorage(): void {
    const local = chromeMock.storage.local;
    const get = local.get.bind(local);
    const set = local.set.bind(local);

    vi.spyOn(local, 'get').mockImplementation((async (keys: string[]) => {
        const snapshot = structuredClone(await get(keys));
        await nextTurn();
        return snapshot;
    }) as never);
    vi.spyOn(local, 'set').mockImplementation((async (items: Record<string, unknown>) => {
        const copy = structuredClone(items);
        await nextTurn();
        await set(copy);
    }) as never);
}
