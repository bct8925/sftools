import { useState, useCallback, useEffect, useRef } from 'react';
import { useConnection } from '../../contexts/ConnectionContext';
import { useProxy } from '../../contexts/ProxyContext';
import { useToast } from '../../contexts/ToastContext';
import { CodeEditor, type CodeEditorRef } from '../code-editor/CodeEditor';
import { Modal } from '../modal/Modal';
import { ButtonIcon } from '../button-icon/ButtonIcon';
import { DebugLogsSettingsModal } from './DebugLogsSettingsModal';
import { getDebugLogsSince, getLogBody, type DebugLogEntry } from '../../api/debug-logs';
import { isStoppedRead } from '../../api/connection-run';
import { getInstanceUrl, getAccessToken, getActiveConnectionId } from '../../auth/auth';
import { filterLines } from '../../lib/apex-utils';
import { getNowISO } from '../../lib/date-utils';
import styles from './DebugLogsTab.module.css';
import { getPlatform, type SubscribeResponse } from '../../platform';
import { STREAMING_FALLBACK_POLL_MS, supportsStreaming } from '../../lib/streaming-support';

const LOGGING_CHANNEL = '/systemTopic/Logging';

const watchingHint = (isStreamingSupported: boolean): string =>
    isStreamingSupported
        ? '// Watching for new debug logs...\n// Click Refresh to fetch logs or wait for auto-refresh (if proxy connected)'
        : `// Watching for new debug logs...\n// Checks every ${STREAMING_FALLBACK_POLL_MS / 1000}s (streaming is unavailable for DPoP sessions), or click Refresh`;

// Format date for display
const formatTime = (isoString: string): string => {
    const date = new Date(isoString);
    return date.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

// Format bytes for display
const formatBytes = (bytes: number): string => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

/**
 * Debug Logs Tab - Live log viewer with Monaco editor and log table
 */
export function DebugLogsTab() {
    const { activeConnection, isAuthenticated } = useConnection();
    const { isConnected: isProxyConnected } = useProxy();
    // DPoP connections can't use CometD, so auto-refresh polls over REST instead
    const isStreamingSupported = supportsStreaming(activeConnection);

    // Viewer state
    const [watchingSince, setWatchingSince] = useState<string | null>(null);
    const [logs, setLogs] = useState<DebugLogEntry[]>([]);
    const [selectedLogBody, setSelectedLogBody] = useState<string>('');
    const [filterText, setFilterText] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [openedLogIds, setOpenedLogIds] = useState<Set<string>>(new Set());

    // CometD subscription state
    const [subscriptionId, setSubscriptionId] = useState<string | null>(null);
    const [isAutoRefreshEnabled, setIsAutoRefreshEnabled] = useState(false);

    // Settings modal state
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);

    const toast = useToast();

    // Editor ref
    const editorRef = useRef<CodeEditorRef>(null);
    const filterTimeoutRef = useRef<number | null>(null);

    // Track watching state in ref for message handler
    const watchingRef = useRef<string | null>(null);
    useEffect(() => {
        watchingRef.current = watchingSince;
    }, [watchingSince]);

    // Clear state on connection change
    useEffect(() => {
        setWatchingSince(null);
        setLogs([]);
        setSelectedLogBody('');
        setFilterText('');
        setSubscriptionId(null);
        setIsAutoRefreshEnabled(false);
        setOpenedLogIds(new Set());
    }, [activeConnection?.id]);

    // Apply filter to log content with debouncing
    const applyFilter = useCallback(() => {
        if (!editorRef.current || !selectedLogBody) return;

        const filter = filterText.trim();
        if (!filter) {
            editorRef.current.setValue(selectedLogBody);
            return;
        }

        const lines = selectedLogBody.split('\n');
        const filtered = filterLines(lines, filter);
        const result =
            filtered.length > 0 ? filtered.join('\n') : `// No lines match "${filterText}"`;

        editorRef.current.setValue(result);
    }, [selectedLogBody, filterText]);

    // Debounce filter application
    useEffect(() => {
        if (filterTimeoutRef.current !== null) {
            clearTimeout(filterTimeoutRef.current);
        }

        filterTimeoutRef.current = window.setTimeout(() => {
            applyFilter();
        }, 200);

        return () => {
            if (filterTimeoutRef.current !== null) {
                clearTimeout(filterTimeoutRef.current);
            }
        };
    }, [applyFilter]);

    // Handle Watch button
    const handleWatch = useCallback(() => {
        const now = getNowISO();
        setWatchingSince(now);
        setLogs([]);
        setSelectedLogBody('');
        editorRef.current?.setValue(watchingHint(isStreamingSupported));
    }, [isStreamingSupported]);

    // Handle Stop button
    const handleStop = useCallback(async () => {
        // Unsubscribe from CometD if subscribed
        if (subscriptionId) {
            try {
                await getPlatform().sendMessage({
                    type: 'unsubscribe',
                    subscriptionId,
                });
            } catch {
                // Ignore errors during cleanup
            }
            setSubscriptionId(null);
            setIsAutoRefreshEnabled(false);
        }
        setWatchingSince(null);
    }, [subscriptionId]);

    // Handle Refresh button
    const handleRefresh = useCallback(async () => {
        if (!watchingSince || !isAuthenticated) return;

        setIsLoading(true);
        const id = toast.show('Fetching logs...', 'loading');

        try {
            const newLogs = await getDebugLogsSince(watchingSince);
            setLogs(newLogs);
            toast.dismiss(id);
        } catch (error) {
            if (isStoppedRead(error)) {
                toast.dismiss(id);
                return;
            }
            toast.update(id, (error as Error).message, 'error');
        } finally {
            setIsLoading(false);
        }
    }, [watchingSince, isAuthenticated, isAutoRefreshEnabled, toast]);

    // Handle Clear button - empties the results table and viewer
    const handleClear = useCallback(() => {
        setLogs([]);
        setSelectedLogBody('');
        setOpenedLogIds(new Set());
        editorRef.current?.setValue(
            watchingSince
                ? watchingHint(isStreamingSupported)
                : '// Click ▶ to start monitoring debug logs'
        );
    }, [watchingSince, isStreamingSupported]);

    // Handle Open Log button
    const handleOpenLog = useCallback(
        async (logId: string) => {
            setIsLoading(true);
            const id = toast.show('Loading log...', 'loading');

            try {
                const body = await getLogBody(logId);
                setSelectedLogBody(body);
                editorRef.current?.setValue(body);
                setOpenedLogIds(prev => new Set(prev).add(logId));
                toast.dismiss(id);
            } catch (error) {
                if (isStoppedRead(error)) {
                    toast.dismiss(id);
                    return;
                }
                toast.update(id, (error as Error).message, 'error');
            } finally {
                setIsLoading(false);
            }
        },
        [toast]
    );

    // CometD subscription for auto-refresh
    useEffect(() => {
        if (!watchingSince || !isProxyConnected || !isAuthenticated || !isStreamingSupported) {
            return;
        }

        let currentSubId: string | null = null;

        const subscribe = async () => {
            try {
                const response = await getPlatform().sendMessage<SubscribeResponse>({
                    type: 'subscribe',
                    instanceUrl: getInstanceUrl(),
                    accessToken: getAccessToken(),
                    connectionId: getActiveConnectionId(),
                    channel: LOGGING_CHANNEL,
                    replayPreset: 'LATEST',
                });

                if (response.success) {
                    currentSubId = response.subscriptionId ?? null;
                    setSubscriptionId(response.subscriptionId ?? null);
                    setIsAutoRefreshEnabled(true);
                }
            } catch {
                // Proxy subscription failed, manual refresh still works
            }
        };

        subscribe();

        return () => {
            if (currentSubId) {
                getPlatform()
                    .sendMessage({
                        type: 'unsubscribe',
                        subscriptionId: currentSubId,
                    })
                    .catch(() => {});
            }
        };
    }, [watchingSince, isProxyConnected, isAuthenticated, isStreamingSupported]);

    // REST polling for auto-refresh when CometD isn't available (DPoP connections)
    useEffect(() => {
        if (!watchingSince || !isAuthenticated || isStreamingSupported) {
            return;
        }

        let inFlight = false;
        const poll = async () => {
            if (inFlight || document.hidden || !watchingRef.current) return;
            inFlight = true;
            try {
                setLogs(await getDebugLogsSince(watchingRef.current));
            } catch {
                // Quiet: the next poll or a manual Refresh will surface persistent errors
            } finally {
                inFlight = false;
            }
        };

        const intervalId = window.setInterval(poll, STREAMING_FALLBACK_POLL_MS);
        return () => window.clearInterval(intervalId);
    }, [watchingSince, isAuthenticated, isStreamingSupported]);

    // Listen for stream events to trigger refresh
    useEffect(() => {
        if (!subscriptionId) return;

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const handler = (message: any) => {
            if (message.type === 'streamEvent' && message.subscriptionId === subscriptionId) {
                // New log event received, trigger refresh
                if (watchingRef.current) {
                    handleRefresh();
                }
            }
        };

        return getPlatform().onMessage(handler);
    }, [subscriptionId, handleRefresh]);

    return (
        <div className={styles.debugLogsTab} data-testid="debug-logs-tab">
            {/* Log Viewer Card */}
            <div className="card">
                <div className={`card-header ${styles.header}`}>
                    <div className={styles.headerRow}>
                        <div className={`card-header-icon ${styles.headerIcon}`}>L</div>
                        <h2>Debug Logs</h2>
                        <div className={styles.headerControls}>
                            <input
                                type="text"
                                className="search-input"
                                placeholder="Filter..."
                                value={filterText}
                                onChange={e => setFilterText(e.target.value)}
                                data-testid="debug-logs-filter-input"
                            />
                        </div>
                    </div>
                    <div className={styles.headerRow}>
                        <div className={styles.headerControls}>
                            <ButtonIcon
                                icon={watchingSince ? 'stop' : 'play'}
                                title={watchingSince ? 'Stop watching' : 'Start watching'}
                                onClick={watchingSince ? handleStop : handleWatch}
                                disabled={!isAuthenticated}
                                data-testid="debug-logs-watch-btn"
                            />
                            <ButtonIcon
                                icon="refresh"
                                title="Refresh logs"
                                onClick={handleRefresh}
                                disabled={isLoading || !watchingSince}
                                data-testid="debug-logs-refresh-btn"
                            />
                            <ButtonIcon
                                icon="trash"
                                title="Clear logs"
                                onClick={handleClear}
                                disabled={logs.length === 0}
                                data-testid="debug-logs-clear-btn"
                            />
                            <ButtonIcon
                                icon="settings"
                                title="Settings"
                                onClick={() => setIsSettingsOpen(true)}
                                data-testid="debug-logs-settings-btn"
                            />
                        </div>
                    </div>
                </div>
                <div className={`card-body ${styles.viewerCardBody}`}>
                    {/* Viewer Layout */}
                    <div className={styles.viewer}>
                        {/* Monaco Editor (2/3) */}
                        <div className={styles.viewerEditor}>
                            <CodeEditor
                                ref={editorRef}
                                language="apex"
                                value="// Click ▶ to start monitoring debug logs"
                                readonly
                                className="monaco-container monaco-container-lg"
                                data-testid="debug-logs-editor"
                            />
                        </div>

                        {/* Log Table (1/3) */}
                        <div className={styles.viewerTable}>
                            {logs.length === 0 ? (
                                <div className={styles.emptyState}>
                                    <div className={styles.emptyStateIcon}>📋</div>
                                    <p>
                                        {watchingSince
                                            ? 'No logs yet. Click Refresh to check.'
                                            : 'Click ▶ to start monitoring.'}
                                    </p>
                                </div>
                            ) : (
                                <table className={styles.logTable} data-testid="debug-logs-table">
                                    <thead>
                                        <tr>
                                            <th>Time</th>
                                            <th>User</th>
                                            <th>Operation</th>
                                            <th>Status</th>
                                            <th>Size</th>
                                            <th></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {logs.map(log => (
                                            <tr
                                                key={log.Id}
                                                className={
                                                    openedLogIds.has(log.Id) ? styles.rowOpened : ''
                                                }
                                                data-testid={`debug-log-row-${log.Id}`}
                                            >
                                                <td className={styles.time}>
                                                    {formatTime(log.StartTime)}
                                                </td>
                                                <td>{log.LogUser?.Name ?? 'Unknown'}</td>
                                                <td>{log.Operation}</td>
                                                <td className={styles.status}>
                                                    <span
                                                        className={
                                                            log.Status === 'Success'
                                                                ? styles.statusSuccess
                                                                : styles.statusError
                                                        }
                                                    >
                                                        {log.Status}
                                                    </span>
                                                </td>
                                                <td className={styles.size}>
                                                    {formatBytes(log.LogLength)}
                                                </td>
                                                <td>
                                                    <button
                                                        className="button-neutral button-sm"
                                                        onClick={() => handleOpenLog(log.Id)}
                                                        disabled={isLoading}
                                                        data-testid={`debug-log-open-${log.Id}`}
                                                    >
                                                        Open
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* Settings Modal */}
            <Modal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)}>
                <DebugLogsSettingsModal onClose={() => setIsSettingsOpen(false)} />
            </Modal>
        </div>
    );
}
