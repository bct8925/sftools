// The Connection a result tab's rows were read through
import { getActiveConnectionId, getInstanceUrl } from '../../auth/auth';

export interface ResultConnection {
    id: string;
    instanceUrl: string;
    label: string;
}

/** The Connection requests go to right now */
export function getRequestConnection(label: string): ResultConnection {
    return { id: getActiveConnectionId() ?? '', instanceUrl: getInstanceUrl(), label };
}

/**
 * LADR: Whether rows read through this Connection can be written back now. Asks auth rather than
 * React state, which can lag behind where requests are really sent.
 */
export function isActiveResultConnection(connection: ResultConnection | null): boolean {
    return (
        connection?.id === getActiveConnectionId() && connection.instanceUrl === getInstanceUrl()
    );
}
