// Keeps every step of a piece of work on the Connection it started with

import {
    getActiveConnectionId,
    getActiveConnectionLabel,
    getAuthorizationHeader,
    getConnectionSwitchSignal,
    getInstanceUrl,
    loadConnections,
} from '../auth/auth';
import { smartFetch, type FetchOptions, type FetchResponse } from './fetch';

/** Thrown when the user switched org, which stops the run */
export class ConnectionSwitchedError extends Error {
    name = 'ConnectionSwitchedError';

    constructor(
        message: string,
        /** True when the run was only reading, so there is nothing for the user to check */
        readonly isRead: boolean
    ) {
        super(message);
    }
}

/**
 * LADR: A read stopped by a switch must leave no trace under the new org: no error, and no change
 * to what the screen shows. Callers check this first when they catch an API error.
 */
export function isStoppedRead(error: unknown): boolean {
    return error instanceof ConnectionSwitchedError && error.isRead;
}

interface Credentials {
    instanceUrl: string;
    authorization: string;
}

/**
 * LADR: One piece of work on one Connection. Create it when the work starts, pass it to every
 * step, and use its connectionId for anything stored about the org.
 * Switching org stops the run for good, even if the user switches back.
 * A token refresh is not a switch: each request uses the Connection's current token.
 */
export class ConnectionRun {
    readonly connectionId = getActiveConnectionId();
    private readonly label = getActiveConnectionLabel();
    private readonly instanceUrl = getInstanceUrl();
    /** Aborts when the user switches org, for work that waits or cancels by signal */
    readonly signal = getConnectionSwitchSignal();
    private isCleanup = false;
    private isChanging: boolean;

    /**
     * @param changesData Set for work that changes the org but starts with a read. Any
     * request other than a GET marks the run by itself.
     */
    constructor({ changesData = false } = {}) {
        this.isChanging = changesData;
    }

    get isStopped(): boolean {
        return !this.isCleanup && this.hasSwitched;
    }

    /** LADR: Throw if the run is stopped, so that nothing is done or reported for the new org */
    assertActive(): void {
        if (!this.isStopped) return;

        if (!this.isChanging) {
            throw new ConnectionSwitchedError('Stopped because you switched org.', true);
        }
        const host = this.instanceUrl.replace('https://', '');
        const org = this.label === host ? host : `${this.label} (${host})`;
        throw new ConnectionSwitchedError(
            `Stopped because you switched org. Some of it may have gone through. Check ${org}.`,
            false
        );
    }

    /**
     * LADR: The same Connection, for undoing what a stopped run started (aborting a Bulk Job).
     * Its requests are still sent after a switch.
     */
    forCleanup(): ConnectionRun {
        const cleanup: ConnectionRun = Object.assign(Object.create(ConnectionRun.prototype), this);
        cleanup.isCleanup = true;
        return cleanup;
    }

    /**
     * LADR: Send a request to this run's org, unless the run is stopped.
     * Call assertActive() before using the answer: the user may have switched meanwhile.
     */
    async send(endpoint: string, options: FetchOptions): Promise<FetchResponse> {
        // LADR: Before the check: a change the switch blocked must still be reported
        if (options.method && options.method !== 'GET') {
            this.isChanging = true;
        }
        this.assertActive();
        // LADR: Read live credentials without awaiting, so no switch can slip in before the send
        const { instanceUrl, authorization } = this.hasSwitched
            ? await this.loadSavedCredentials()
            : { instanceUrl: getInstanceUrl(), authorization: getAuthorizationHeader() };

        try {
            return await smartFetch(
                `${instanceUrl}${endpoint}`,
                { ...options, headers: { Authorization: authorization, ...options.headers } },
                this.connectionId
            );
        } catch (error) {
            this.assertActive();
            throw error;
        }
    }

    private get hasSwitched(): boolean {
        return this.signal.aborted;
    }

    /** LADR: This run's Connection is no longer the active one, so read its token from storage */
    private async loadSavedCredentials(): Promise<Credentials> {
        const connections = await loadConnections();
        const connection = connections.find(c => c.id === this.connectionId);
        if (!connection) {
            throw new Error('The Connection of the stopped run is no longer saved');
        }

        return {
            instanceUrl: connection.instanceUrl,
            authorization: `${connection.tokenType ?? 'Bearer'} ${connection.accessToken}`,
        };
    }
}
