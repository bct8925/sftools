import { useState, useEffect, useCallback } from 'react';
import { useConnection } from '../contexts/ConnectionContext';
import { onActiveConnectionRemoved } from '../auth/auth';
import { Modal } from '../components/modal/Modal';
import styles from './AuthExpirationHandler.module.css';

/**
 * Tells the user that their active connection was removed outside this window.
 * The page stays disconnected until they pick another one.
 */
export function ConnectionRemovedHandler() {
    const { connections } = useConnection();
    const [removedLabel, setRemovedLabel] = useState<string | null>(null);

    useEffect(() => {
        onActiveConnectionRemoved(setRemovedLabel);
    }, []);

    const handleClose = useCallback(() => {
        setRemovedLabel(null);
    }, []);

    const nextStep =
        connections.length > 0 ? 'Pick a connection.' : 'Add a connection in Settings.';

    return (
        <Modal isOpen={removedLabel !== null} onClose={handleClose}>
            <div className={`modal-dialog ${styles.dialog}`}>
                <h2>Connection Removed</h2>
                <p>
                    <strong>{removedLabel}</strong> was removed. {nextStep}
                </p>
                <div className="modal-buttons">
                    <button className="button-brand" onClick={handleClose}>
                        OK
                    </button>
                </div>
            </div>
        </Modal>
    );
}
