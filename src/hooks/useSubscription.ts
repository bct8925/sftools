// The whole life of one Subscription: open, match messages, drop, close.
// Tools say which Channel to open and what an event means to them.

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAccessToken, getActiveConnectionId, getInstanceUrl } from '../auth/auth';
import { useConnection } from '../contexts/ConnectionContext';
import { useProxy } from '../contexts/ProxyContext';
import { getPlatform, type HostMessage, type SubscribeResponse } from '../platform';

interface SubscriptionRequest {
    channel: string;
    replayPreset: string;
    replayId?: string;
}

export interface SubscriptionEvent {
    channel?: string;
    protocol?: string;
    replayId?: number | string;
    payload?: unknown;
    error?: string;
}

type SubscriptionStatus = 'closed' | 'opening' | 'open';

interface SubscriptionHandlers {
    onOpen?: (request: SubscriptionRequest) => void;
    onEvent: (event: SubscriptionEvent) => void;
    /** The Subscription ended without the user asking, or never opened */
    onDrop: (reason: string) => void;
}

/** One open() call, from the request until its close */
interface Attempt {
    /** Null until the host replies */
    subscriptionId: string | null;
    /** Messages that arrived before the reply named our subscriptionId */
    early: HostMessage[];
    stopListening: () => void;
}

const STREAM_MESSAGE_TYPES = ['streamEvent', 'streamError', 'streamEnd'];

function sendUnsubscribe(subscriptionId: string): void {
    // LADR: The host may have dropped it already, so a failure here needs no action
    getPlatform()
        .sendMessage({ type: 'unsubscribe', subscriptionId })
        .catch(() => {});
}

/**
 * At most one Subscription, belonging to the Active Connection it was opened on.
 * It closes when the Active Connection changes or the component unmounts.
 * Every Subscription the host opens is sent exactly one unsubscribe.
 */
export function useSubscription(handlers: SubscriptionHandlers) {
    const { activeConnection } = useConnection();
    const { isConnected: isProxyConnected } = useProxy();
    const [status, setStatus] = useState<SubscriptionStatus>('closed');
    const attemptRef = useRef<Attempt | null>(null);
    const handlersRef = useRef(handlers);

    useEffect(() => {
        handlersRef.current = handlers;
    });

    const close = useCallback(() => {
        const attempt = attemptRef.current;
        if (!attempt) {
            return;
        }

        attemptRef.current = null;
        attempt.stopListening();
        setStatus('closed');
        // Without an ID yet, open() unsubscribes when the reply arrives
        if (attempt.subscriptionId) {
            sendUnsubscribe(attempt.subscriptionId);
        }
    }, []);

    const drop = useCallback(
        (reason: string) => {
            if (!attemptRef.current) {
                return;
            }

            close();
            handlersRef.current.onDrop(reason);
        },
        [close]
    );

    const handleMessage = useCallback(
        (attempt: Attempt, message: HostMessage) => {
            if (
                attemptRef.current !== attempt ||
                message.subscriptionId !== attempt.subscriptionId
            ) {
                return;
            }

            if (message.type === 'streamEvent' && message.event) {
                handlersRef.current.onEvent(message.event as SubscriptionEvent);
            } else if (message.type === 'streamError') {
                drop((message.error as string | undefined) || 'Stream error');
            } else if (message.type === 'streamEnd') {
                drop('Stream ended by server');
            }
        },
        [drop]
    );

    const open = useCallback(
        async (request: SubscriptionRequest) => {
            close();
            const attempt: Attempt = { subscriptionId: null, early: [], stopListening: () => {} };
            attemptRef.current = attempt;
            attempt.stopListening = getPlatform().onMessage(message => {
                if (!STREAM_MESSAGE_TYPES.includes(message.type)) {
                    return;
                }

                if (attempt.subscriptionId) {
                    handleMessage(attempt, message);
                } else {
                    attempt.early.push(message);
                }
            });
            setStatus('opening');

            let response: SubscribeResponse;
            try {
                response = await getPlatform().sendMessage<SubscribeResponse>({
                    type: 'subscribe',
                    instanceUrl: getInstanceUrl(),
                    accessToken: getAccessToken(),
                    connectionId: getActiveConnectionId(),
                    ...request,
                });
            } catch (error) {
                response = { success: false, error: (error as Error).message };
            }

            const isClosed = attemptRef.current !== attempt;
            if (!response.success || !response.subscriptionId) {
                if (!isClosed) {
                    drop(response.error || 'Subscription failed');
                }
                return;
            }

            if (isClosed) {
                sendUnsubscribe(response.subscriptionId);
                return;
            }

            attempt.subscriptionId = response.subscriptionId;
            setStatus('open');
            handlersRef.current.onOpen?.(request);
            attempt.early.splice(0).forEach(message => handleMessage(attempt, message));
        },
        [close, drop, handleMessage]
    );

    // LADR: Order matters: on unmount this closes first, so the proxy cleanup below stays quiet
    useEffect(() => close, [activeConnection?.id, close]);

    // LADR: A cleanup, so it runs before a Tool's own effects can close the Subscription silently
    useEffect(() => {
        if (!isProxyConnected) {
            return;
        }

        return () => drop('Proxy disconnected');
    }, [isProxyConnected, drop]);

    return { status, open, close };
}
