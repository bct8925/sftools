// Web Locks stand-in: jsdom has no navigator.locks. Exclusive locks only, first come first served.

export function createLocksMock(): Pick<LockManager, 'request'> {
    const queues = new Map<string, Promise<unknown>>();
    const request = (name: string, task: () => unknown): Promise<unknown> => {
        const result = (queues.get(name) ?? Promise.resolve()).then(task);
        // A failed task still releases the lock
        queues.set(
            name,
            result.catch(() => {})
        );
        return result;
    };
    return { request: request as LockManager['request'] };
}
