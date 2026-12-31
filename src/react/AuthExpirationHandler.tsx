import { useState, useEffect, useCallback } from 'react';
import { useConnection } from '../contexts/ConnectionContext';
import { onAuthExpired, getSessionType } from '../auth/auth';
import { startAuthorizationWithLegacyOffer } from '../auth/start-authorization';
import { Modal } from '../components/modal/Modal';
import { getPlatform } from '../platform';
import styles from './AuthExpirationHandler.module.css';

/**
 * Handles auth expiration events by showing a modal with options to
 * re-authorize, delete the connection, or dismiss.
 */
export function AuthExpirationHandler() {
    const { connections, removeConnection } = useConnection();
    const [expiredId, setExpiredId] = useState<string | null>(null);
    const expiredConnection = connections.find(c => c.id === expiredId) ?? null;

    useEffect(() => {
        // Keep the first one while its prompt is open
        onAuthExpired(connectionId => setExpiredId(current => current ?? connectionId));
    }, []);

    // A connection removed meanwhile can't be re-authorized or deleted, so drop its prompt for good
    useEffect(() => {
        if (expiredId && !expiredConnection) {
            setExpiredId(null);
        }
    }, [expiredId, expiredConnection]);

    const handleReauthorize = useCallback(async () => {
        if (!expiredConnection) return;

        // Start OAuth flow; offers Legacy if this session type can't sign in
        const started = await startAuthorizationWithLegacyOffer(
            expiredConnection.instanceUrl,
            expiredConnection.clientId,
            expiredConnection.id,
            getSessionType(expiredConnection)
        );
        if (!started) return;

        setExpiredId(null);
    }, [expiredConnection]);

    const handleDelete = useCallback(async () => {
        if (!expiredConnection) return;

        await removeConnection(expiredConnection.id);

        setExpiredId(null);
    }, [expiredConnection, removeConnection]);

    const handleDismiss = useCallback(() => {
        setExpiredId(null);
    }, []);

    // VS Code connections belong to the sf CLI; sftools can't delete them
    const canDelete = getPlatform().capabilities.manageConnections;

    return (
        <Modal isOpen={expiredConnection !== null} onClose={handleDismiss}>
            <div className={`modal-dialog ${styles.dialog}`}>
                <h2>Authorization Lost</h2>
                <p>
                    The session for <strong>{expiredConnection?.label}</strong> has expired.
                </p>
                <div className="modal-buttons">
                    <button className="button-brand" onClick={handleReauthorize}>
                        Re-authorize
                    </button>
                    {canDelete && (
                        <button className="button-neutral" onClick={handleDelete}>
                            Delete
                        </button>
                    )}
                    <button className="button-neutral" onClick={handleDismiss}>
                        Dismiss
                    </button>
                </div>
            </div>
        </Modal>
    );
}
