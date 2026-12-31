// The one owner of describes. Callers ask for an object; this decides whether to answer from
// memory, from storage or from Salesforce.

import type { DescribeGlobalResult, ObjectDescribeResult } from '../types/salesforce';
import { getActiveConnectionId } from '../auth/auth';
import { storage } from '../platform';
import { ConnectionRun } from './connection-run';
import { API_VERSION } from './constants';
import { salesforceRequest } from './salesforce-request';

const STORAGE_PREFIX = 'describeCache_';
const SOBJECTS_PATH = `/services/data/v${API_VERSION}/sobjects`;

type Describe = DescribeGlobalResult | ObjectDescribeResult;

interface StoredDescribes {
    global: DescribeGlobalResult | null;
    objects: Record<string, ObjectDescribeResult>;
}

/** One thing to describe: an object, or the org's list of objects */
interface DescribeTarget<T extends Describe> {
    /** The same for every spelling of an object's name, since Salesforce ignores its case */
    key: string;
    path: string;
    find(stored: StoredDescribes): T | undefined;
    /** Replace the stored describe, or only remove it when there is no new one */
    replace(stored: StoredDescribes, describe?: T): void;
}

interface DescribeRequest {
    run: ConnectionRun;
    describe: Promise<Describe>;
}

const OBJECT_LIST: DescribeTarget<DescribeGlobalResult> = {
    key: '',
    path: SOBJECTS_PATH,
    // Older versions cached Salesforce's error list for a 404, so check the shape
    find: ({ global }) => (Array.isArray(global?.sobjects) ? global : undefined),
    replace: (stored, describe) => {
        stored.global = describe ?? null;
    },
};

function buildObjectTarget(objectType: string): DescribeTarget<ObjectDescribeResult> {
    const key = objectType.toLowerCase();
    const findNames = ({ objects }: StoredDescribes) =>
        Object.keys(objects).filter(name => name.toLowerCase() === key);

    return {
        key,
        path: `${SOBJECTS_PATH}/${objectType}/describe`,
        find: stored =>
            findNames(stored)
                .map(name => stored.objects[name])
                .find(describe => Array.isArray(describe?.fields)),
        replace: (stored, describe) => {
            for (const name of findNames(stored)) {
                delete stored.objects[name];
            }
            if (describe) {
                stored.objects[objectType] = describe;
            }
        },
    };
}

/**
 * The describes of one Connection. Storage holds all of them under one key and is shared by
 * every window. Memory holds the ones this window read, so that Query suggestions don't read
 * the whole key on each keystroke, and is dropped whenever that key changes.
 */
class ConnectionDescribes {
    private readonly storageKey: string;
    private memory = new Map<string, Describe>();
    /** The newest request for each target. Only its answer is stored. */
    private readonly requests = new Map<string, DescribeRequest>();

    constructor(connectionId: string) {
        this.storageKey = `${STORAGE_PREFIX}${connectionId}`;
        // Another window refreshed or cleared the cache, or the Connection was removed
        storage.onChanged(changes => {
            if (this.storageKey in changes) {
                this.dropMemory();
            }
        });
    }

    async get<T extends Describe>(
        target: DescribeTarget<T>,
        bypassCache: boolean,
        run: ConnectionRun
    ): Promise<T> {
        const cached = bypassCache ? undefined : await this.read(target);
        // The request below goes to the active Connection, so that must still be this one
        run.assertActive();
        if (cached) return cached;

        const running = this.requests.get(target.key);
        // A refresh needs an answer newer than the running request, and a stopped one has none
        const canJoin = running && !bypassCache && !running.run.isStopped;
        const request = canJoin ? running : this.startRequest(target);
        try {
            return (await request.describe) as T;
        } finally {
            run.assertActive();
        }
    }

    /** Make the next get() ask Salesforce, even if an older request is still running */
    async forget(target: DescribeTarget<Describe>): Promise<void> {
        this.requests.delete(target.key);
        await this.changeStored(stored => target.replace(stored));
    }

    async clear(): Promise<void> {
        this.requests.clear();
        await this.lock(() => storage.remove(this.storageKey));
        this.dropMemory();
    }

    private async read<T extends Describe>(target: DescribeTarget<T>): Promise<T | undefined> {
        const inMemory = this.memory.get(target.key);
        if (inMemory) return inMemory as T;

        // If the cache changes while storage is read, this map is no longer the one in use
        const { memory } = this;
        const describe = target.find(await this.readStored());
        if (describe) {
            memory.set(target.key, describe);
        }
        return describe;
    }

    private startRequest<T extends Describe>(target: DescribeTarget<T>): DescribeRequest {
        // A run of its own, because several callers can wait for one request
        const run = new ConnectionRun();
        const request = { run, describe: this.load(target, run) };
        this.requests.set(target.key, request);
        return request;
    }

    private async load<T extends Describe>(
        target: DescribeTarget<T>,
        run: ConnectionRun
    ): Promise<T> {
        const isNewest = () => this.requests.get(target.key)?.run === run;
        try {
            const describe = await requestDescribe(target, run);
            await this.changeStored(stored => {
                if (!isNewest()) return false;
                target.replace(stored, describe);
            });
            return describe;
        } finally {
            if (isNewest()) {
                this.requests.delete(target.key);
            }
        }
    }

    /** Read, change and save as one step. Return false from `change` to save nothing. */
    private async changeStored(change: (stored: StoredDescribes) => false | void): Promise<void> {
        await this.lock(async () => {
            const stored = await this.readStored();
            if (change(stored) === false) return;

            await storage.set({ [this.storageKey]: stored });
        });
        this.dropMemory();
    }

    private async readStored(): Promise<StoredDescribes> {
        const { [this.storageKey]: stored } = await storage.get([this.storageKey]);
        return (stored as StoredDescribes | undefined) ?? { global: null, objects: {} };
    }

    /**
     * Windows in Chrome share this lock. VS Code panels may not. Two of them saving at once can
     * then lose an entry, which costs one more request later.
     */
    private async lock(change: () => Promise<void>): Promise<void> {
        await navigator.locks.request(`sftools:${this.storageKey}`, change);
    }

    private dropMemory(): void {
        this.memory = new Map();
    }
}

const describesByConnection = new Map<string, ConnectionDescribes>();

function getDescribes(connectionId: string): ConnectionDescribes {
    let describes = describesByConnection.get(connectionId);
    if (!describes) {
        describes = new ConnectionDescribes(connectionId);
        describesByConnection.set(connectionId, describes);
    }
    return describes;
}

async function requestDescribe<T extends Describe>(
    { path }: DescribeTarget<T>,
    run: ConnectionRun
): Promise<T> {
    const { json } = await salesforceRequest<T>(path, { run });
    if (!json) {
        throw new Error(`No describe data returned from ${path}`);
    }
    return json;
}

function getDescribe<T extends Describe>(
    target: DescribeTarget<T>,
    bypassCache: boolean,
    run: ConnectionRun
): Promise<T> {
    return run.connectionId
        ? getDescribes(run.connectionId).get(target, bypassCache, run)
        : requestDescribe(target, run);
}

/**
 * Get global describe metadata (all objects)
 * @param bypassCache Ask Salesforce, and update the cache for every tool
 */
export async function getGlobalDescribe(
    bypassCache = false,
    run = new ConnectionRun()
): Promise<DescribeGlobalResult> {
    return getDescribe(OBJECT_LIST, bypassCache, run);
}

/**
 * Get object describe metadata (field definitions, etc.)
 * Cheap to call often: repeat calls are answered from memory.
 * @param bypassCache Ask Salesforce, and update the cache for every tool
 */
export async function getObjectDescribe(
    objectType: string,
    bypassCache = false,
    run = new ConnectionRun()
): Promise<ObjectDescribeResult> {
    return getDescribe(buildObjectTarget(objectType), bypassCache, run);
}

/**
 * Call this after sftools changes an object's fields, so the old describe isn't used again.
 * It never rejects: a cache problem must not make the change itself look failed.
 */
export async function forgetObjectDescribe(
    objectType: string,
    connectionId: string | null
): Promise<void> {
    if (!connectionId) return;

    try {
        await getDescribes(connectionId).forget(buildObjectTarget(objectType));
    } catch (error) {
        console.error('Failed to update the describe cache:', error);
    }
}

/**
 * Clear describe cache for the current connection
 */
export async function clearDescribeCache(): Promise<void> {
    const connectionId = getActiveConnectionId();
    if (!connectionId) return;

    await getDescribes(connectionId).clear();
}

/**
 * Migrate describe cache from old single-key format to per-connection keys
 * Should be called once during app initialization
 */
export async function migrateDescribeCache(): Promise<boolean> {
    const OLD_KEY = 'describeCache';
    const data = await storage.get([OLD_KEY]);
    const oldCache = data[OLD_KEY];

    if (!oldCache || typeof oldCache !== 'object') return false;

    // Migrate each connection to its own key
    const updates: Record<string, unknown> = {};
    for (const [connectionId, cacheData] of Object.entries(oldCache)) {
        updates[`${STORAGE_PREFIX}${connectionId}`] = cacheData;
    }

    // Write new keys and remove old
    if (Object.keys(updates).length > 0) {
        await storage.set(updates);
    }
    await storage.remove(OLD_KEY);

    return true;
}
