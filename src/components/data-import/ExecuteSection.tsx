// Execute section — import button, results, and downloads
import { useCallback } from 'react';
import { getPlatform } from '../../platform';
import { downloadCsv } from '../../lib/csv-utils';
import { OPERATION_LABELS } from './operations';
import { describeOutcome } from './outcome';
import type { BulkIngestOperation, DataImportOutcome } from '../../types/salesforce';
import styles from './DataImportTab.module.css';

interface ExecuteSectionProps {
    operation: BulkIngestOperation;
    rowCount: number;
    isReadyToExecute: boolean;
    jobPhase: 'idle' | 'running' | 'finished' | 'failed';
    jobResult: DataImportOutcome | null;
    error: string | null;
    objectName: string | null;
    onExecute: () => void;
    onCancel: () => void;
}

export function ExecuteSection({
    operation,
    rowCount,
    isReadyToExecute,
    jobPhase,
    jobResult,
    error,
    objectName,
    onExecute,
    onCancel,
}: ExecuteSectionProps) {
    const operationLabel = OPERATION_LABELS[operation];

    const handleExecute = useCallback(async () => {
        const label = objectName ?? 'records';
        const isConfirmed = await getPlatform().confirm(
            `${operationLabel} ${rowCount.toLocaleString()} ${label} records? This cannot be undone.`
        );
        if (!isConfirmed) return;
        onExecute();
    }, [onExecute, rowCount, objectName, operationLabel]);

    const handleDownloadSuccess = useCallback(() => {
        downloadCsv(jobResult!.successCsv, `${objectName ?? 'import'}_success.csv`);
    }, [jobResult, objectName]);

    const handleDownloadFailure = useCallback(() => {
        downloadCsv(jobResult!.failureCsv, `${objectName ?? 'import'}_failure.csv`);
    }, [jobResult, objectName]);

    const handleDownloadUnprocessed = useCallback(() => {
        downloadCsv(jobResult!.unprocessedCsv, `${objectName ?? 'import'}_unprocessed.csv`);
    }, [jobResult, objectName]);

    return (
        <div className="card">
            <div className="card-header">
                <h3>5. Execute</h3>
            </div>
            <div className="card-body">
                <div className={styles.executeActions}>
                    {jobPhase === 'running' ? (
                        <button className="button-neutral" onClick={onCancel} type="button">
                            Cancel {operationLabel}
                        </button>
                    ) : (
                        <button
                            className="button-brand"
                            onClick={handleExecute}
                            disabled={!isReadyToExecute}
                            type="button"
                            data-testid="data-import-execute-btn"
                        >
                            {operationLabel}
                        </button>
                    )}
                </div>

                {error && <div className={styles.errorBanner}>{error}</div>}

                {jobResult && (
                    <div className={styles.results} data-testid="data-import-results">
                        <div className={styles.resultHeadline}>{describeOutcome(jobResult)}</div>

                        {jobResult.problems.length > 0 && (
                            <div className={`${styles.errorBanner} ${styles.problems}`}>
                                {jobResult.problems.map((problem, i) => (
                                    <div key={i}>{problem}</div>
                                ))}
                            </div>
                        )}

                        <div className={styles.resultSummary}>
                            {jobResult.successCount > 0 && (
                                <span className={styles.resultSuccess}>
                                    ✓ {jobResult.successCount.toLocaleString()} succeeded
                                </span>
                            )}
                            {jobResult.failureCount > 0 && (
                                <span className={styles.resultFailure}>
                                    ✗ {jobResult.failureCount.toLocaleString()} failed
                                </span>
                            )}
                            {jobResult.unprocessedCount > 0 && (
                                <span className={styles.resultUnprocessed}>
                                    ○ {jobResult.unprocessedCount.toLocaleString()} unprocessed
                                </span>
                            )}
                            {jobResult.notSentCount > 0 && (
                                <span className={styles.resultUnprocessed}>
                                    – {jobResult.notSentCount.toLocaleString()} not sent
                                </span>
                            )}
                            {jobResult.unknownCount > 0 && (
                                <span className={styles.resultFailure}>
                                    ? {jobResult.unknownCount.toLocaleString()} with no result
                                </span>
                            )}
                        </div>

                        {jobResult.unknownCount > 0 && (
                            <p className={styles.resultNote}>
                                Rows with no result may or may not be in the org. Check Salesforce
                                before you import them again.
                            </p>
                        )}

                        <div className={styles.downloadButtons}>
                            {jobResult.successCount > 0 && jobResult.successCsv && (
                                <button
                                    className="button-neutral"
                                    onClick={handleDownloadSuccess}
                                    type="button"
                                >
                                    Download Success ({jobResult.successCount.toLocaleString()})
                                </button>
                            )}
                            {jobResult.failureCount > 0 && jobResult.failureCsv && (
                                <button
                                    className="button-neutral"
                                    onClick={handleDownloadFailure}
                                    type="button"
                                >
                                    Download Failures ({jobResult.failureCount.toLocaleString()})
                                </button>
                            )}
                            {jobResult.unprocessedCount > 0 && jobResult.unprocessedCsv && (
                                <button
                                    className="button-neutral"
                                    onClick={handleDownloadUnprocessed}
                                    type="button"
                                >
                                    Download Unprocessed (
                                    {jobResult.unprocessedCount.toLocaleString()})
                                </button>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
