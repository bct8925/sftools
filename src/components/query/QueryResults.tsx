import type { QueryTabState } from './useQueryState';
import { QueryResultsTable } from './QueryResultsTable';
import styles from './QueryTab.module.css';

interface QueryResultsProps {
    activeTab: QueryTabState | null;
    editingEnabled: boolean;
    /** Whether the rows can't be changed or added to */
    isReadOnly: boolean;
    onFieldChange: (
        recordId: string,
        fieldName: string,
        value: unknown,
        originalValue: unknown
    ) => void;
    filterText: string;
    onLoadMore?: () => void;
    instanceUrl?: string;
    selectionEnabled: boolean;
    selectedRecords: Set<string>;
    onToggleSelection: (recordId: string) => void;
    /** Called to select all (with IDs) or deselect all (with empty array) visible records */
    onToggleSelectAll: (recordIds: string[]) => void;
}

export function QueryResults({
    activeTab,
    editingEnabled,
    isReadOnly,
    onFieldChange,
    filterText,
    onLoadMore,
    instanceUrl,
    selectionEnabled,
    selectedRecords,
    onToggleSelection,
    onToggleSelectAll,
}: QueryResultsProps) {
    if (!activeTab) {
        return (
            <div className={styles.results}>
                <div className={styles.resultsEmpty}>No query results to display</div>
            </div>
        );
    }

    if (activeTab.isLoading) {
        return (
            <div className={styles.results}>
                <div className={styles.resultsLoading}>
                    <div className={styles.spinner} />
                    <div>Loading query results...</div>
                </div>
            </div>
        );
    }

    if (activeTab.error) {
        return (
            <div className={styles.results}>
                <div className={styles.resultsError} data-testid="query-results-error">
                    {activeTab.error}
                </div>
            </div>
        );
    }

    if (activeTab.records.length === 0) {
        return (
            <div className={styles.results}>
                <div className={styles.resultsEmpty}>No records found</div>
            </div>
        );
    }

    const isEditMode = editingEnabled && activeTab.isEditable;
    const showingCount = activeTab.records.length;
    const totalCount = activeTab.totalSize;
    const hasMore = !isReadOnly && !activeTab.done && activeTab.nextRecordsUrl;

    return (
        <>
            <div className={styles.results}>
                <QueryResultsTable
                    records={activeTab.records}
                    columns={activeTab.columns}
                    objectName={activeTab.objectName}
                    fieldDescribe={activeTab.fieldDescribe}
                    modifiedRecords={activeTab.modifiedRecords}
                    isEditMode={isEditMode}
                    isReadOnly={isReadOnly}
                    onFieldChange={onFieldChange}
                    filterText={filterText}
                    instanceUrl={instanceUrl}
                    selectionEnabled={selectionEnabled}
                    selectedRecords={selectedRecords}
                    onToggleSelection={onToggleSelection}
                    onToggleSelectAll={onToggleSelectAll}
                />
            </div>
            <div className={styles.resultsFooter} data-testid="query-results-footer">
                <span className={styles.recordCount} data-testid="query-record-count">
                    Showing {showingCount.toLocaleString()} of {totalCount.toLocaleString()} records
                </span>
                {hasMore &&
                    onLoadMore &&
                    (activeTab.isLoadingMore ? (
                        <div
                            className={styles.loadMoreSpinner}
                            data-testid="query-load-more-spinner"
                        >
                            <div className={styles.spinnerSmall} />
                            <span>Loading...</span>
                        </div>
                    ) : (
                        <button
                            className={`button-neutral ${styles.loadMoreBtn}`}
                            onClick={onLoadMore}
                            data-testid="query-load-more-btn"
                        >
                            Load More
                        </button>
                    ))}
            </div>
        </>
    );
}
