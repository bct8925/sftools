import { useRef, useState, useEffect, useCallback } from 'react';
import { CodeEditor, type CodeEditorRef } from '../code-editor/CodeEditor';
import { ChannelSelector } from './ChannelSelector';
import { EventPublisher } from './EventPublisher';
import { CollapseChevron } from '../collapse-chevron/CollapseChevron';
import { useConnection } from '../../contexts/ConnectionContext';
import { useProxy } from '../../contexts/ProxyContext';
import { useToast } from '../../contexts/ToastContext';
import { useSubscription, type SubscriptionEvent } from '../../hooks/useSubscription';
import { getAllStreamingChannels } from '../../api/salesforce';
import { ButtonIcon } from '../button-icon/ButtonIcon';
import { Modal } from '../modal/Modal';
import { EventsSettingsModal } from './EventsSettingsModal';
import { buildChannelOptions } from '../../lib/events-utils';
import { getSavedEventChannel, saveEventChannel } from '../../lib/event-channel-storage';
import { DPOP_STREAMING_UNSUPPORTED, supportsStreaming } from '../../lib/streaming-support';
import styles from './EventsTab.module.css';

interface StreamingChannels {
    platformEvents: Array<{ QualifiedApiName: string; Label?: string; DeveloperName: string }>;
    standardEvents: Array<{ name: string; label: string }>;
    pushTopics: Array<{ Name: string }>;
    systemTopics: Array<{ channel: string; label: string }>;
}

interface StreamEvent {
    id: string;
    timestamp: string;
    replayId?: number | string;
    channel: string;
    eventType: string;
    payload: unknown;
    isSystemMessage?: boolean;
}

const generateEventId = (): string => {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

const extractEventType = (payload: unknown, channel: string): string => {
    if (typeof payload === 'object' && payload !== null) {
        const p = payload as Record<string, unknown>;
        if (p.schema && typeof p.schema === 'string') {
            const parts = p.schema.split('/');
            return parts[parts.length - 1] || 'Unknown';
        }
        if (p.sobject && typeof p.sobject === 'object') {
            const sobject = p.sobject as Record<string, unknown>;
            const attrs = sobject.attributes as Record<string, unknown> | undefined;
            if (attrs?.type && typeof attrs.type === 'string') {
                return attrs.type;
            }
        }
    }
    return channel || 'Unknown';
};

// Decode gRPC base64 replay ID bytes to a readable number
const formatReplayId = (replayId: number | string | undefined): string => {
    if (replayId === undefined) return '-';
    if (typeof replayId === 'number') return String(replayId);
    try {
        const binary = atob(replayId);
        let value = BigInt(0);
        for (let i = 0; i < binary.length; i++) {
            value = (value << BigInt(8)) | BigInt(binary.charCodeAt(i));
        }
        return value.toString();
    } catch {
        return replayId;
    }
};

const formatTime = (isoString: string): string => {
    const date = new Date(isoString);
    return date.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

const NO_CHANNELS: StreamingChannels = {
    platformEvents: [],
    standardEvents: [],
    pushTopics: [],
    systemTopics: [],
};

const hasChannel = (channels: StreamingChannels, channel: string): boolean =>
    buildChannelOptions(
        channels.platformEvents,
        channels.standardEvents,
        channels.pushTopics,
        channels.systemTopics
    ).some(group => group.options.some(option => option.value === channel));

// LADR: Without the saved Channel the tab still works, so a failed read must not hide the others
const loadSavedChannel = (connectionId: string): Promise<string> =>
    getSavedEventChannel(connectionId).catch(err => {
        console.error('Error loading saved event channel:', err);
        return '';
    });

const MAX_EVENTS = 100;
const MAX_SYSTEM_EVENTS = 50;

/**
 * Events Tab - Unified Streaming (gRPC Pub/Sub + CometD)
 */
export function EventsTab() {
    const { isAuthenticated, activeConnection } = useConnection();
    const { isConnected: isProxyConnected } = useProxy();
    const isStreamingSupported = supportsStreaming(activeConnection);
    const connectionId = activeConnection?.id;
    const toast = useToast();

    const streamEditorRef = useRef<CodeEditorRef>(null);

    const [events, setEvents] = useState<StreamEvent[]>([]);
    const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
    const [openedEventIds, setOpenedEventIds] = useState<Set<string>>(() => new Set());

    const [channels, setChannels] = useState<StreamingChannels>(NO_CHANNELS);

    const [selectedChannel, setSelectedChannel] = useState('');
    const [replayPreset, setReplayPreset] = useState('LATEST');
    const [replayId, setReplayId] = useState('');

    const [isSettingsOpen, setIsSettingsOpen] = useState(false);

    const [isStreamingCollapsed, setIsStreamingCollapsed] = useState(false);
    const handleToggleStreaming = useCallback(() => setIsStreamingCollapsed(prev => !prev), []);

    const handleEventReceived = useCallback(
        (eventData: SubscriptionEvent, isSystemMessage: boolean) => {
            const timestamp = new Date().toISOString();
            const id = generateEventId();

            const event: StreamEvent = {
                id,
                timestamp,
                replayId: eventData.replayId,
                channel: eventData.channel || selectedChannel,
                eventType: isSystemMessage
                    ? eventData.error
                        ? 'Error'
                        : 'System'
                    : extractEventType(eventData.payload, eventData.channel || selectedChannel),
                payload: eventData.error ? { message: eventData.error } : eventData.payload || {},
                isSystemMessage,
            };

            setEvents(prev => {
                const next = [...prev, event];

                let nonSystemCount = 0;
                let systemCount = 0;
                for (const e of next) {
                    if (e.isSystemMessage) systemCount++;
                    else nonSystemCount++;
                }

                if (nonSystemCount > MAX_EVENTS) {
                    const idx = next.findIndex(e => !e.isSystemMessage);
                    if (idx !== -1) next.splice(idx, 1);
                }

                if (systemCount > MAX_SYSTEM_EVENTS) {
                    const idx = next.findIndex(e => e.isSystemMessage);
                    if (idx !== -1) next.splice(idx, 1);
                }

                return next;
            });
        },
        [selectedChannel]
    );

    const addSystemMessage = useCallback(
        (message: string) => handleEventReceived({ payload: { message } }, true),
        [handleEventReceived]
    );

    const reportProblem = useCallback(
        (toastText: string, error: string) => {
            toast.show(toastText, 'error');
            handleEventReceived({ error }, true);
        },
        [toast, handleEventReceived]
    );

    const { status, open, close } = useSubscription({
        onOpen: ({ channel, replayPreset }) =>
            addSystemMessage(`Subscribed to ${channel} (replay: ${replayPreset})`),
        onEvent: eventData => handleEventReceived(eventData, false),
        onDrop: reason => reportProblem('Stream error', reason),
    });
    const isSubscribed = status !== 'closed';

    const toggleSubscription = useCallback(() => {
        if (isSubscribed) {
            close();
            addSystemMessage('Unsubscribed');
            return;
        }

        if (!isStreamingSupported) {
            reportProblem('Streaming unavailable', DPOP_STREAMING_UNSUPPORTED);
            return;
        }

        if (!isProxyConnected) {
            reportProblem(
                'Proxy required',
                'Streaming requires the local proxy. Open Settings to connect.'
            );
            return;
        }

        open({
            channel: selectedChannel,
            replayPreset,
            replayId: replayPreset === 'CUSTOM' ? replayId : undefined,
        });
    }, [
        isSubscribed,
        isStreamingSupported,
        isProxyConnected,
        selectedChannel,
        replayPreset,
        replayId,
        open,
        close,
        addSystemMessage,
        reportProblem,
    ]);

    const handleOpenEvent = useCallback((event: StreamEvent) => {
        const formatted = JSON.stringify(event.payload, null, 2);
        streamEditorRef.current?.setValue(formatted);
        setSelectedEventId(event.id);
        setOpenedEventIds(prev => new Set(prev).add(event.id));
    }, []);

    const clearStream = useCallback(() => {
        setEvents([]);
        setSelectedEventId(null);
        setOpenedEventIds(new Set());
        streamEditorRef.current?.setValue('// Click Open on any event to view details\n');
    }, []);

    const handleChannelChange = useCallback(
        (channel: string) => {
            setSelectedChannel(channel);
            if (!connectionId) {
                return;
            }

            saveEventChannel(connectionId, channel).catch(err =>
                console.error('Error saving event channel:', err)
            );
        },
        [connectionId]
    );

    // LADR: A new Active Connection means a new org: start over with its Channels
    useEffect(() => {
        let isStale = false;

        const loadChannels = async () => {
            try {
                // LADR: Shown together, so the user can't pick a Channel that a late restore undoes
                const [channelData, savedChannel] = await Promise.all([
                    getAllStreamingChannels(),
                    connectionId ? loadSavedChannel(connectionId) : '',
                ]);
                if (isStale) {
                    return;
                }

                setChannels(channelData);
                if (hasChannel(channelData, savedChannel)) {
                    setSelectedChannel(savedChannel);
                }
            } catch (err) {
                console.error('Error loading streaming channels:', err);
            }
        };

        setEvents([]);
        setSelectedEventId(null);
        setOpenedEventIds(new Set());
        streamEditorRef.current?.setValue('// Subscribe to a channel to see events here\n');
        setChannels(NO_CHANNELS);
        setSelectedChannel('');
        if (isAuthenticated) {
            loadChannels();
        }

        return () => {
            isStale = true;
        };
    }, [connectionId, isAuthenticated]);

    return (
        <div className={styles.eventsTab} data-testid="events-tab">
            <div
                className={`card ${styles.streamingCard} ${isStreamingCollapsed ? styles.streamingCardCollapsed : ''}`}
            >
                <div className={`card-header ${styles.header}`}>
                    <div className={styles.headerRow}>
                        <div className={`card-header-icon ${styles.headerIconEvents}`}>E</div>
                        <h2 className="card-collapse-title" onClick={handleToggleStreaming}>
                            Streaming
                        </h2>
                        <CollapseChevron
                            isOpen={!isStreamingCollapsed}
                            onClick={handleToggleStreaming}
                        />

                        <div className={styles.headerControls}>
                            <ButtonIcon
                                icon={isSubscribed ? 'stop' : 'play'}
                                title={
                                    !isStreamingSupported
                                        ? DPOP_STREAMING_UNSUPPORTED
                                        : isSubscribed
                                          ? 'Unsubscribe'
                                          : 'Subscribe'
                                }
                                onClick={toggleSubscription}
                                disabled={
                                    !isAuthenticated ||
                                    !selectedChannel ||
                                    (!isStreamingSupported && !isSubscribed)
                                }
                                data-testid="event-subscribe-btn"
                            />
                            <ButtonIcon
                                icon="settings"
                                title="Settings"
                                onClick={() => setIsSettingsOpen(true)}
                                data-testid="event-settings-btn"
                            />
                            <ButtonIcon
                                icon="trash"
                                title="Clear stream"
                                onClick={clearStream}
                                data-testid="event-clear-btn"
                            />
                        </div>
                    </div>
                </div>
                <div
                    className={`card-body ${styles.streamingCardBody}`}
                    hidden={isStreamingCollapsed}
                >
                    {!isStreamingSupported && (
                        <p className={styles.notice} data-testid="event-streaming-unsupported">
                            {DPOP_STREAMING_UNSUPPORTED} Publishing still works.
                        </p>
                    )}
                    <div className="form-element">
                        <label htmlFor="event-channel-select">Channel</label>
                        <ChannelSelector
                            platformEvents={channels.platformEvents}
                            standardEvents={channels.standardEvents}
                            pushTopics={channels.pushTopics}
                            systemTopics={channels.systemTopics}
                            value={selectedChannel}
                            onChange={handleChannelChange}
                            disabled={isSubscribed}
                            data-testid="event-channel-select"
                        />
                    </div>
                    <div className={styles.viewer}>
                        <CodeEditor
                            ref={streamEditorRef}
                            language="json"
                            value="// Subscribe to and open an event"
                            readonly
                            className={`monaco-container ${styles.streamEditor}`}
                            data-testid="event-stream-editor"
                        />

                        <div className={styles.viewerTable}>
                            {events.length === 0 ? (
                                <div className={styles.emptyState}>
                                    <div className={styles.emptyStateIcon}></div>
                                    <p>Subscribe to a channel to see events</p>
                                </div>
                            ) : (
                                <table className={styles.eventTable} data-testid="event-table">
                                    <thead>
                                        <tr>
                                            <th>Time</th>
                                            <th>Replay ID</th>
                                            <th>Event Type</th>
                                            <th></th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {[...events].reverse().map(event => (
                                            <tr
                                                key={event.id}
                                                className={`${openedEventIds.has(event.id) ? styles.rowOpened : ''} ${
                                                    event.isSystemMessage ? styles.rowSystem : ''
                                                }`}
                                                data-testid={`event-row-${event.id}`}
                                            >
                                                <td className={styles.time}>
                                                    {formatTime(event.timestamp)}
                                                </td>
                                                <td className={styles.replayIdCell}>
                                                    {formatReplayId(event.replayId)}
                                                </td>
                                                <td>{event.eventType}</td>
                                                <td>
                                                    <button
                                                        className="button-neutral button-sm"
                                                        onClick={() => handleOpenEvent(event)}
                                                        data-testid={`event-open-${event.id}`}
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

            <EventPublisher platformEvents={channels.platformEvents} />

            <Modal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)}>
                <EventsSettingsModal
                    replayPreset={replayPreset}
                    onReplayPresetChange={setReplayPreset}
                    replayId={replayId}
                    onReplayIdChange={setReplayId}
                    disabled={isSubscribed}
                    onClose={() => setIsSettingsOpen(false)}
                />
            </Modal>
        </div>
    );
}
