import {
    createContext,
    useContext,
    useState,
    useEffect,
    useCallback,
    useMemo,
    useRef,
    useSyncExternalStore,
    type ReactNode,
} from 'react';
import type { SalesforceConnection } from '../types/salesforce';
import { salesforceRequest } from '../api/salesforce-request';
import { API_VERSION } from '../api/constants';
import {
    loadConnections,
    setActiveConnection as setActiveConn,
    addConnection as addConn,
    updateConnection as updateConn,
    removeConnection as removeConn,
    getActiveConnection,
    getActiveConnectionId,
    subscribeToActiveConnection,
    isAuthenticated as checkAuth,
    type ConnectionData,
} from '../auth/auth';
import { getPlatform, storage } from '../platform';
import { getToolsWithUnsavedChanges } from '../hooks/useUnsavedChanges';

interface ConnectionContextType {
    connections: SalesforceConnection[];
    activeConnection: SalesforceConnection | null;
    isAuthenticated: boolean;
    isLoading: boolean;
    setActiveConnection: (conn: SalesforceConnection | null) => Promise<void>;
    addConnection: (data: ConnectionData) => Promise<SalesforceConnection>;
    updateConnection: (id: string, updates: Partial<SalesforceConnection>) => Promise<void>;
    removeConnection: (id: string) => Promise<void>;
    refreshConnections: () => Promise<void>;
}

const ConnectionContext = createContext<ConnectionContextType | null>(null);

/**
 * Choose the connection a new sftools page starts on:
 * the sf CLI default org when there is one (VS Code), otherwise the most recently used.
 */
export function pickInitialConnection(
    connections: SalesforceConnection[]
): SalesforceConnection | null {
    if (connections.length === 0) return null;
    const defaultConnection = connections.find(c => c.isDefault);
    if (defaultConnection) return defaultConnection;
    return [...connections].sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))[0];
}

function confirmLeavingUnsavedChanges(tools: string[]): Promise<boolean> {
    return getPlatform().confirm(
        `You have unsaved changes in ${tools.join(', ')}. ` +
            "They can't be saved while another Connection is active. Switch anyway?"
    );
}

interface ConnectionProviderProps {
    children: ReactNode;
    /**
     * For a page that belongs to one connection: use this one or none, never another.
     * Null when the page should have one but wasn't told which.
     */
    fixedConnectionId?: string | null;
}

export function ConnectionProvider({ children, fixedConnectionId }: ConnectionProviderProps) {
    const [connections, setConnections] = useState<SalesforceConnection[]>([]);
    const activeConnection = useSyncExternalStore(subscribeToActiveConnection, getActiveConnection);
    const [isLoading, setIsLoading] = useState(true);
    const hadConnections = useRef(false);

    // Refresh connections from storage and choose the active one when this page needs one.
    // auth.ts owns the active connection and takes over saved changes to it by itself.
    const refreshConnections = useCallback(async () => {
        const conns = await loadConnections();
        setConnections(conns);

        const activeId = getActiveConnectionId();
        const wantedId = fixedConnectionId === undefined ? activeId : fixedConnectionId;
        let active = conns.find(c => c.id === wantedId) || null;

        // Only a page that had nothing to pick from gets a connection by itself. After a removal
        // it stays disconnected, so no work reaches an org the user didn't pick.
        if (!active && !hadConnections.current && fixedConnectionId === undefined) {
            active = pickInitialConnection(conns);
        }
        // Losing it is left to auth.ts, which also reports the removal
        if (active && active.id !== activeId) {
            setActiveConn(active);
        }
        hadConnections.current = conns.length > 0;
    }, [fixedConnectionId]);

    // Initial load
    useEffect(() => {
        refreshConnections().then(() => {
            setIsLoading(false);

            // Validate session on panel open — triggers reauth modal on 401
            if (checkAuth()) {
                salesforceRequest(`/services/data/v${API_VERSION}/`).catch(() => {});
            }
        });

        // Listen for storage changes from other tabs (or the sf CLI org list in VS Code)
        return storage.onChanged(changes => {
            if (changes.connections) {
                refreshConnections();
            }
        });
    }, [refreshConnections]);

    // Every switch the user makes comes through here. Disconnecting (null) is not asked about:
    // it follows a removal, which has its own prompt, or a lost session.
    const setActiveConnection = useCallback(async (conn: SalesforceConnection | null) => {
        const tools = getToolsWithUnsavedChanges();
        const mustAsk = conn && conn.id !== getActiveConnectionId() && tools.length > 0;
        // With nothing to ask, switch at once: no request may slip in before it
        if (mustAsk && !(await confirmLeavingUnsavedChanges(tools))) return;

        setActiveConn(conn);
        // Update lastUsedAt timestamp when switching connections
        if (conn) {
            await updateConn(conn.id, {});
        }
    }, []);

    const addConnection = useCallback(
        async (data: ConnectionData) => {
            const newConn = await addConn(data);
            await refreshConnections();
            return newConn;
        },
        [refreshConnections]
    );

    const updateConnection = useCallback(
        async (id: string, updates: Partial<SalesforceConnection>) => {
            await updateConn(id, updates);
            await refreshConnections();
        },
        [refreshConnections]
    );

    const removeConnection = useCallback(
        async (id: string) => {
            // First, so that auth doesn't report this window's own removal
            if (id === getActiveConnectionId()) {
                await setActiveConnection(null);
            }
            await removeConn(id);
            await refreshConnections();
        },
        [refreshConnections, setActiveConnection]
    );

    // Memoize context value to prevent unnecessary re-renders
    const value = useMemo<ConnectionContextType>(
        () => ({
            connections,
            activeConnection,
            isAuthenticated: checkAuth(),
            isLoading,
            setActiveConnection,
            addConnection,
            updateConnection,
            removeConnection,
            refreshConnections,
        }),
        [
            connections,
            activeConnection,
            isLoading,
            setActiveConnection,
            addConnection,
            updateConnection,
            removeConnection,
            refreshConnections,
        ]
    );

    return <ConnectionContext.Provider value={value}>{children}</ConnectionContext.Provider>;
}

export function useConnection() {
    const context = useContext(ConnectionContext);
    if (!context) {
        throw new Error('useConnection must be used within ConnectionProvider');
    }
    return context;
}
