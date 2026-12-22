import { useRef, useState, useEffect, useCallback } from 'react';
import { CodeEditor, type CodeEditorRef } from '../code-editor/CodeEditor';
import { ChannelSelector } from './ChannelSelector';
import { EventPublisher } from './EventPublisher';
import { CollapseChevron } from '../collapse-chevron/CollapseChevron';
import { useConnection } from '../../contexts/ConnectionContext';
import { useProxy } from '../../contexts/ProxyContext';
import { getAllStreamingChannels } from '../../api/salesforce';
import { ButtonIcon } from '../button-icon/ButtonIcon';
import { Modal } from '../modal/Modal';
import { EventsSettingsModal } from './EventsSettingsModal';
import { useStreamSubscription } from './useStreamSubscription';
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

const NO_CHANNELS: StreamingChannels = {
    platformEvents: [],
    standardEvents: [],
    pushTopics: [],
    systemTopics: [],
};

// Whether the channel is one the selector offers
const hasChannel = (channels: StreamingChannels, channel: string): boolean =>
    buildChannelOptions(
        channels.platformEvents,
        channels.standardEvents,
        channels.pushTopics,
        channels.systemTopics
    ).some(group => group.options.some(option => option.value === channel));

// Generate unique event ID
const generateEventId = (): string => {
    return `${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
};

// Extract event type from payload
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

// Format time for display
const formatTime = (isoString: string): string => {
    const date = new Date(isoString);
    return date.toLocaleTimeString(undefined, {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    });
};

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

    const streamEditorRef = useRef<CodeEditorRef>(null);

    // Event table state
    const [events, setEvents] = useState<StreamEvent[]>([]);
    const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
    const [openedEventIds, setOpenedEventIds] = useState<Set<string>>(() => new Set());

    // Channel data
    const [channels, setChannels] = useState<StreamingChannels>(NO_CHANNELS);

    // Subscription state
    const [selectedChannel, setSelectedChannel] = useState('');
    const [replayPreset, setReplayPreset] = useState('LATEST');
    const [replayId, setReplayId] = useState('');

    // Settings modal state
    const [isSettingsOpen, setIsSettingsOpen] = useState(false);

    // Streaming card collapse state
    const [isStreamingCollapsed, setIsStreamingCollapsed] = useState(false);
    const handleToggleStreaming = useCallback(() => setIsStreamingCollapsed(prev => !prev), []);

    // Handle event received from subscription
    const handleEventReceived = useCallback(
        (
            eventData: {
                channel?: string;
                protocol?: string;
                replayId?: number | string;
                payload?: unknown;
                error?: string;
            },
            isSystemMessage: boolean
        ) => {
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

                // Count both types in a single pass
                let nonSystemCount = 0;
                let systemCount = 0;
                for (const e of next) {
                    if (e.isSystemMessage) systemCount++;
                    else nonSystemCount++;
                }

                // Enforce limit on non-system events while preserving order
                if (nonSystemCount > MAX_EVENTS) {
                    const idx = next.findIndex(e => !e.isSystemMessage);
                    if (idx !== -1) next.splice(idx, 1);
                }

                // Enforce limit on system events
                if (systemCount > MAX_SYSTEM_EVENTS) {
                    const idx = next.findIndex(e => e.isSystemMessage);
                    if (idx !== -1) next.splice(idx, 1);
                }

                return next;
            });
        },
        [selectedChannel]
    );

    // Open event in Monaco editor
    const handleOpenEvent = useCallback((event: StreamEvent) => {
        const formatted = JSON.stringify(event.payload, null, 2);
        streamEditorRef.current?.setValue(formatted);
        setSelectedEventId(event.id);
        setOpenedEventIds(prev => new Set(prev).add(event.id));
    }, []);

    // Clear stream and events
    const clearStream = useCallback(() => {
        setEvents([]);
        setSelectedEventId(null);
        setOpenedEventIds(new Set());
        streamEditorRef.current?.setValue('// Click Open on any event to view details\n');
    }, []);

    // Select a channel and remember it for the active connection
    const handleChannelChange = useCallback(
        (channel: string) => {
            setSelectedChannel(channel);
            if (!connectionId) return;

            saveEventChannel(connectionId, channel).catch(err =>
                console.error('Error saving event channel:', err)
            );
        },
        [connectionId]
    );

    // Load channels from API, then select the connection's saved channel if it still exists.
    // isCurrent turns false once the connection changes, so late results are dropped.
    const loadChannels = useCallback(
        async (isCurrent: () => boolean) => {
            if (!isAuthenticated || !connectionId) {
                setChannels(NO_CHANNELS);
                return;
            }

            try {
                const channelData = await getAllStreamingChannels();
                if (!isCurrent()) return;
                setChannels(channelData);

                const savedChannel = await getSavedEventChannel(connectionId);
                if (!isCurrent() || !hasChannel(channelData, savedChannel)) return;
                // Keep a channel the user picked in the meantime
                setSelectedChannel(prev => prev || savedChannel);
            } catch (err) {
                console.error('Error loading streaming channels:', err);
            }
        },
        [isAuthenticated, connectionId]
    );

    // Stream subscription hook
    const { isSubscribed, toggleSubscription, handleDisconnect } = useStreamSubscription({
        selectedChannel,
        replayPreset,
        replayId,
        isAuthenticated,
        isProxyConnected,
        isStreamingSupported,
        onEventReceived: handleEventReceived,
    });

    // Drop the previous org's channels, so none can be picked for the new one.
    // By id: activeConnection is also replaced when its token is refreshed.
    useEffect(() => {
        setChannels(NO_CHANNELS);
        setSelectedChannel('');
    }, [connectionId]);

    // Handle connection change - reload channels for new org
    useEffect(() => {
        let isCurrent = true;

        const handleConnectionChange = async () => {
            // Unsubscribe from current channel if subscribed
            await handleDisconnect();
            if (!isCurrent) return;

            // Clear events, stream and reload channels
            setEvents([]);
            setSelectedEventId(null);
            setOpenedEventIds(new Set());
            streamEditorRef.current?.setValue('// Subscribe to a channel to see events here\n');
            await loadChannels(() => isCurrent);
        };

        handleConnectionChange();

        return () => {
            isCurrent = false;
        };
    }, [activeConnection, loadChannels, handleDisconnect]);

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
                    {/* Viewer Layout */}
                    <div className={styles.viewer}>
                        {/* Monaco Editor */}
                        <CodeEditor
                            ref={streamEditorRef}
                            language="json"
                            value="// Subscribe to and open an event"
                            readonly
                            className={`monaco-container ${styles.streamEditor}`}
                            data-testid="event-stream-editor"
                        />

                        {/* Event Table (1/3) */}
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

            {/* Settings Modal */}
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
