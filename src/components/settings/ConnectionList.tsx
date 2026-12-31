import { useState, useCallback } from 'react';
import { useConnection } from '../../contexts/ConnectionContext';
import { startAuthorizationWithLegacyOffer } from '../../auth/start-authorization';
import { getSessionType } from '../../auth/auth';
import { getToolsWithUnsavedChanges } from '../../hooks/useUnsavedChanges';
import type { SessionType } from '../../types/salesforce';
import { ConnectionCard } from './ConnectionCard';
import styles from './ConnectionList.module.css';

interface ConnectionListProps {
    onEditConnection: (connectionId: string) => void;
}

export function ConnectionList({ onEditConnection }: ConnectionListProps) {
    const { connections, activeConnection, removeConnection, setActiveConnection } =
        useConnection();
    const [showAddForm, setShowAddForm] = useState(false);
    const [loginDomain, setLoginDomain] = useState('auto');
    const [customDomain, setCustomDomain] = useState('');
    const [newClientId, setNewClientId] = useState('');
    const [newSessionType, setNewSessionType] = useState<SessionType>('DPoP');

    const handleAddConnection = async () => {
        let domain: string | null = loginDomain;

        if (domain === 'auto') {
            domain = null;
        } else if (domain === 'custom') {
            domain = customDomain.trim();
            if (!domain) {
                alert('Please enter a custom domain');
                return;
            }
            if (!domain.startsWith('https://')) {
                domain = `https://${domain}`;
            }
        }

        const clientId = newClientId.trim() || null;

        if (!(await startAuthorizationWithLegacyOffer(domain, clientId, null, newSessionType))) {
            return;
        }

        setShowAddForm(false);
        setLoginDomain('auto');
        setCustomDomain('');
        setNewClientId('');
        setNewSessionType('DPoP');
    };

    const handleReauth = useCallback(
        async (connectionId: string) => {
            const connection = connections.find(c => c.id === connectionId);
            if (!connection) return;

            await startAuthorizationWithLegacyOffer(
                connection.instanceUrl,
                connection.clientId,
                connectionId,
                getSessionType(connection)
            );
        },
        [connections]
    );

    const handleDelete = useCallback(
        async (connectionId: string) => {
            const wasActive = activeConnection?.id === connectionId;
            const tools = wasActive ? getToolsWithUnsavedChanges() : [];
            const warning = tools.length
                ? `You have unsaved changes in ${tools.join(', ')} that can't be saved once this connection is removed. `
                : '';
            if (!confirm(`${warning}Remove this connection?`)) return;

            if (wasActive) {
                setActiveConnection(null);
            }

            await removeConnection(connectionId);
        },
        [activeConnection?.id, setActiveConnection, removeConnection]
    );

    return (
        <div>
            <div className={styles.connectionList}>
                {connections.length === 0 ? (
                    <div className={styles.noConnections}>No connections saved</div>
                ) : (
                    connections.map(conn => (
                        <ConnectionCard
                            key={conn.id}
                            connection={conn}
                            isActive={conn.id === activeConnection?.id}
                            onEdit={onEditConnection}
                            onReauth={handleReauth}
                            onDelete={handleDelete}
                        />
                    ))
                )}
            </div>

            {!showAddForm ? (
                <button className="button-brand" onClick={() => setShowAddForm(true)}>
                    + Add Connection
                </button>
            ) : (
                <div className={styles.addForm}>
                    <div className="form-element">
                        <label>LOGIN DOMAIN</label>
                        <select
                            className="select"
                            value={loginDomain}
                            onChange={e => setLoginDomain(e.target.value)}
                        >
                            <option value="auto">Auto-detect (Current Tab)</option>
                            <option value="https://login.salesforce.com">
                                Production (login.salesforce.com)
                            </option>
                            <option value="https://test.salesforce.com">
                                Sandbox (test.salesforce.com)
                            </option>
                            <option value="custom">Custom Domain...</option>
                        </select>
                    </div>
                    {loginDomain === 'custom' && (
                        <div className="form-element">
                            <label>CUSTOM DOMAIN</label>
                            <input
                                type="text"
                                className="input"
                                value={customDomain}
                                onChange={e => setCustomDomain(e.target.value)}
                                placeholder="https://mycompany.my.salesforce.com"
                            />
                        </div>
                    )}
                    <div className="form-element">
                        <label>CLIENT ID (OPTIONAL)</label>
                        <input
                            type="text"
                            className="input"
                            value={newClientId}
                            onChange={e => setNewClientId(e.target.value)}
                            placeholder="Leave blank to use default"
                        />
                        <span className={styles.fieldHint}>
                            External Client App or Connected App client ID for this org
                        </span>
                    </div>
                    <div className="form-element">
                        <label>SESSION TYPE</label>
                        <select
                            className="select"
                            value={newSessionType}
                            onChange={e => setNewSessionType(e.target.value as SessionType)}
                            data-testid="add-connection-session-type"
                        >
                            <option value="DPoP">DPoP (recommended)</option>
                            <option value="Bearer">Bearer (allows streaming)</option>
                            <option value="Legacy">Legacy (no site access)</option>
                        </select>
                        <span className={styles.fieldHint}>
                            DPoP binds the session to this browser. Bearer is needed for streaming,
                            if the app allows it. Legacy is a Bearer session that never asks for
                            Salesforce site access: it signs in through the proxy, or without a
                            refresh token when the proxy is off.
                        </span>
                    </div>
                    <div className={styles.buttonRow}>
                        <button className="button-brand" onClick={handleAddConnection}>
                            Authorize
                        </button>
                        <button className="button-neutral" onClick={() => setShowAddForm(false)}>
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            <details className={styles.instructions}>
                <summary>Connected App Configuration</summary>
                <ol>
                    <li>In Salesforce Setup, create an External Client App or Connected App</li>
                    <li>
                        Callback URL: <code>https://sftools.dev/callback</code>
                    </li>
                    <li>
                        OAuth Scopes: <code>api, web, refresh_token</code>
                    </li>
                    <li>
                        Require <code>PKCE</code> and enable <code>refresh token rotation</code>
                    </li>
                    <li>
                        Disable{' '}
                        <code>Require secret for Web Server, Require secret for Refresh Token</code>{' '}
                        (sftools is a public client with no secret)
                    </li>
                    <li>
                        Requiring <code>DPoP</code> is optional; if you do, use the DPoP session
                        type, since Bearer and Legacy sessions can't sign in to that app
                    </li>
                    <li>
                        Legacy sessions without the proxy use the implicit flow, so the app must
                        allow it
                    </li>
                </ol>
            </details>
        </div>
    );
}
