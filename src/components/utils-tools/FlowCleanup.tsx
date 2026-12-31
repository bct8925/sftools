import { useState, useCallback, useEffect } from 'react';
import { useConnection } from '../../contexts/ConnectionContext';
import { searchFlows, getFlowVersions, deleteInactiveFlowVersions } from '../../api/salesforce';
import { ConnectionRun, isStoppedRead } from '../../api/connection-run';
import { buildBulkDeleteReport } from '../../lib/bulk-delete-report';
import { getPlatform } from '../../platform';
import type { SObject } from '../../types/salesforce';
import { SearchBox, type SearchBoxRenderData } from './SearchBox';
import sharedStyles from './utils-tools.module.css';
import styles from './FlowCleanup.module.css';

interface Flow extends SObject {
    DeveloperName: string;
}

interface FlowVersion extends SObject {
    Status: string;
    VersionNumber: number;
}

type StatusType = 'loading' | 'success' | 'error';

/**
 * Flow Version Cleanup Tool.
 * Searches flows and deletes inactive flow versions to reduce metadata size.
 */
export function FlowCleanup() {
    const { activeConnection } = useConnection();

    const [selectedFlowId, setSelectedFlowId] = useState<string | null>(null);
    const [selectedFlowName, setSelectedFlowName] = useState<string | null>(null);
    const [versions, setVersions] = useState<FlowVersion[]>([]);
    const [showVersions, setShowVersions] = useState(false);
    const [status, setStatus] = useState<{
        type: StatusType;
        message: string;
    } | null>(null);

    // Clear state on connection change
    useEffect(() => {
        setSelectedFlowId(null);
        setSelectedFlowName(null);
        setVersions([]);
        setShowVersions(false);
        setStatus(null);
    }, [activeConnection?.id]);

    const handleFlowSelect = useCallback(async (flow: unknown) => {
        const flowObj = flow as Flow;
        setSelectedFlowId(flowObj.Id);
        setSelectedFlowName(flowObj.DeveloperName);

        setStatus({ type: 'loading', message: 'Loading versions...' });

        try {
            const flowVersions = (await getFlowVersions(flowObj.Id)) as FlowVersion[];
            setVersions(flowVersions);
            setShowVersions(true);
            setStatus(null);
        } catch (error) {
            if (isStoppedRead(error)) return;
            setStatus({ type: 'error', message: (error as Error).message });
            setShowVersions(false);
        }
    }, []);

    const handleDeleteVersions = useCallback(async () => {
        const inactiveVersions = versions.filter(v => v.Status !== 'Active');
        if (inactiveVersions.length === 0) return;

        const run = new ConnectionRun();
        const isConfirmed = await getPlatform().confirm(
            `Delete ${inactiveVersions.length} inactive flow version(s)?`
        );
        // The org can change while the question is open
        if (!isConfirmed || run.isStopped) return;

        setStatus({ type: 'loading', message: 'Deleting versions...' });

        try {
            const versionIds = inactiveVersions.map(v => v.Id);
            const result = await deleteInactiveFlowVersions(versionIds);
            const report = buildBulkDeleteReport(result, 'version', versionId => {
                const version = inactiveVersions.find(v => v.Id === versionId);
                return `Version ${version?.VersionNumber}`;
            });
            setStatus({ type: report.type, message: report.summary });

            // Keep the versions that failed on screen, so the user can try them again
            const failedIds = new Set(result.failures.map(failure => failure.id));
            setVersions(versions.filter(v => v.Status === 'Active' || failedIds.has(v.Id)));
            setShowVersions(failedIds.size > 0);
            if (report.failureDetails) getPlatform().alert(report.failureDetails);
        } catch (error) {
            setStatus({ type: 'error', message: (error as Error).message });
        }
    }, [versions]);

    const renderFlowSearch = useCallback((flow: unknown): SearchBoxRenderData => {
        const flowObj = flow as Flow;
        return {
            id: flowObj.Id,
            name: flowObj.DeveloperName,
        };
    }, []);

    const activeVersion = versions.find(v => v.Status === 'Active');
    const inactiveVersions = versions.filter(v => v.Status !== 'Active');
    const inactiveCount = inactiveVersions.length;

    return (
        <div className="card" data-testid="flow-cleanup">
            <div className="card-header">
                <div className={`card-header-icon ${styles.headerIcon}`}>F</div>
                <h2>Flow Version Cleanup</h2>
            </div>
            <div className="card-body">
                <p className={sharedStyles.toolDescription}>
                    Delete inactive flow versions to reduce metadata size.
                </p>
                <SearchBox
                    searchFn={searchFlows}
                    renderFn={renderFlowSearch}
                    label="FLOW SEARCH"
                    placeholder="Search flows by name..."
                    onSelect={handleFlowSelect}
                    inputTestId="flow-cleanup-search"
                    dropdownTestId="flow-cleanup-dropdown"
                />
                {showVersions && (
                    <div className={styles.versions} data-testid="flow-cleanup-versions">
                        <div className={sharedStyles.toolSummary} data-testid="flow-cleanup-info">
                            <strong>{selectedFlowName}</strong>
                            <br />
                            Total versions: {versions.length}
                            <br />
                            Active version: {activeVersion?.VersionNumber || 'None'}
                            <br />
                            Inactive versions: {inactiveCount}
                        </div>
                        <button
                            className="button-brand"
                            disabled={inactiveCount === 0}
                            onClick={handleDeleteVersions}
                            data-testid="flow-cleanup-delete-btn"
                        >
                            {inactiveCount === 0
                                ? 'No Inactive Versions'
                                : `Delete ${inactiveCount} Inactive Version${inactiveCount !== 1 ? 's' : ''}`}
                        </button>
                    </div>
                )}
                {status && (
                    <div className={sharedStyles.toolStatus} data-testid="flow-cleanup-status">
                        <span className={`status-indicator status-${status.type}`}></span>
                        <span
                            className={sharedStyles.toolStatusText}
                            data-testid="flow-cleanup-status-text"
                        >
                            {status.message}
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
}
