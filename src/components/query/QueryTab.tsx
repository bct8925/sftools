import { useState, useCallback, useRef, useEffect } from 'react';
import { useConnection } from '../../contexts/ConnectionContext';
import { useToast } from '../../contexts/ToastContext';
import { useFilteredResults } from '../../hooks/useFilteredResults';
import { ButtonIcon, ButtonIconOption, ButtonIconCheckbox } from '../button-icon/ButtonIcon';
import { ButtonDropdown } from '../button-dropdown/ButtonDropdown';
import { QueryEditor, clearQueryAutocompleteState, type QueryEditorRef } from './QueryEditor';
import { QueryTabs } from './QueryTabs';
import { QueryResults } from './QueryResults';
import { QueryHistory, type ScriptHistoryRef } from './QueryHistory';
import { useQueryState, normalizeQuery } from './useQueryState';
import { useQueryExecution } from './useQueryExecution';
import { isActiveResultConnection } from './result-connection';
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges';
import { executeBulkQueryExport, updateRecord, deleteRecord } from '../../api/salesforce';
import {
    getValueByPath,
    formatCellValue,
    escapeCsvField,
    getExportFilename,
    downloadCsv,
} from '../../lib/csv-utils';
import { countCsvDataRows } from '../../lib/csv-parse';
import { CollapseChevron } from '../collapse-chevron/CollapseChevron';
import styles from './QueryTab.module.css';
import { getPlatform, storage } from '../../platform';

const DEFAULT_QUERY = `SELECT
    Id,
    Name
FROM Account
LIMIT 10`;

export function QueryTab() {
    const { isAuthenticated, activeConnection } = useConnection();

    const {
        state,
        activeTab,
        findTabByQuery,
        addTab,
        removeTab,
        setActiveTab,
        setLoading,
        setLoadingMore,
        setError,
        setResults,
        appendResults,
        setModified,
        clearModified,
        clearAllModified,
        updateRecordData,
        toggleRecordSelection,
        selectAllRecords,
        clearSelection,
        removeRecords,
    } = useQueryState();

    const [useToolingApi, setUseToolingApi] = useState(false);
    const [includeDeleted, setIncludeDeleted] = useState(false);
    const [editingEnabled, setEditingEnabled] = useState(false);
    const [bulkExportInProgress, setBulkExportInProgress] = useState(false);
    const [isQueryCollapsed, setIsQueryCollapsed] = useState(false);
    // LADR: Results start collapsed for a cleaner initial view; they auto-expand when
    // a query is run or a result tab is refreshed.
    const [isResultsCollapsed, setIsResultsCollapsed] = useState(true);

    const [lineNumbers, setLineNumbers] = useState<'on' | 'off'>('on');
    const [wordWrap, setWordWrap] = useState<'on' | 'off'>('on');
    const [autocomplete, setAutocomplete] = useState<'on' | 'off'>('on');
    const editorSettingsLoadedRef = useRef(false);
    const handleToggleQuery = useCallback(() => setIsQueryCollapsed(prev => !prev), []);
    const handleToggleResults = useCallback(() => setIsResultsCollapsed(prev => !prev), []);
    const toast = useToast();
    const toastIdRef = useRef<string | null>(null);

    const { filterText, setFilterText, handleFilterChange } = useFilteredResults();

    const editorRef = useRef<QueryEditorRef>(null);
    const [initialQuery, setInitialQuery] = useState<string | null>(null);

    useEffect(() => {
        storage.get(['queryHistory', 'queryFavorites']).then(data => {
            const history = data.queryHistory as
                | Array<{ query: string; timestamp: number }>
                | undefined;
            const favorites = data.queryFavorites as
                | Array<{ query: string; timestamp: number }>
                | undefined;

            const lastHistory = history?.[0];
            const lastFavorite = favorites?.reduce(
                (latest, fav) => (!latest || fav.timestamp > latest.timestamp ? fav : latest),
                undefined as (typeof favorites)[0] | undefined
            );

            let lastQuery: string | undefined;
            if (lastHistory && lastFavorite) {
                lastQuery =
                    lastHistory.timestamp > lastFavorite.timestamp
                        ? lastHistory.query
                        : lastFavorite.query;
            } else if (lastHistory) {
                lastQuery = lastHistory.query;
            } else if (lastFavorite) {
                lastQuery = lastFavorite.query;
            }

            setInitialQuery(lastQuery ?? DEFAULT_QUERY);
        });
    }, []);

    useEffect(() => {
        storage.get('queryEditorSettings').then(data => {
            const settings = data.queryEditorSettings as
                | {
                      lineNumbers?: 'on' | 'off';
                      wordWrap?: 'on' | 'off';
                      autocomplete?: 'on' | 'off';
                  }
                | undefined;
            if (settings?.lineNumbers) setLineNumbers(settings.lineNumbers);
            if (settings?.wordWrap) setWordWrap(settings.wordWrap);
            if (settings?.autocomplete) setAutocomplete(settings.autocomplete);
            editorSettingsLoadedRef.current = true;
        });
    }, []);

    useEffect(() => {
        if (!editorSettingsLoadedRef.current) return;
        storage.set({
            queryEditorSettings: { lineNumbers, wordWrap, autocomplete },
        });
    }, [lineNumbers, wordWrap, autocomplete]);

    const historyRef = useRef<ScriptHistoryRef>(null);
    const saveToHistory = useCallback(async (query: string, metadata?: { objectName?: string }) => {
        await historyRef.current?.saveToHistory(query, metadata);
    }, []);

    const { fetchQueryData, executeQuery, loadMore } = useQueryExecution({
        editorRef,
        useToolingApi,
        includeDeleted,
        setLoading,
        setResults,
        appendResults,
        setLoadingMore,
        setError,
        findTabByQuery,
        setActiveTab,
        addTab,
        normalizeQuery,
        setFilterText,
        saveToHistory,
    });

    useEffect(() => {
        clearQueryAutocompleteState();
    }, [activeConnection?.id]);

    useUnsavedChanges(
        'Query',
        state.tabs.some(
            tab => tab.modifiedRecords.size > 0 && isActiveResultConnection(tab.connection)
        )
    );

    const runQuery = useCallback(() => {
        setIsResultsCollapsed(false);
        executeQuery();
    }, [executeQuery]);

    const handleTabRefresh = useCallback(
        async (tabId: string) => {
            const tab = state.tabs.find(t => t.id === tabId);
            if (!tab) return;

            const losesChanges =
                tab.modifiedRecords.size > 0 && !isActiveResultConnection(tab.connection);
            const source = tab.connection?.label ?? 'another Connection';
            if (
                losesChanges &&
                !(await getPlatform().confirm(
                    `Refreshing discards your unsaved changes from ${source}. Refresh?`
                ))
            ) {
                return;
            }

            setIsResultsCollapsed(false);
            await fetchQueryData(tabId, tab.query);
        },
        [state.tabs, fetchQueryData]
    );

    const handleTabSelect = useCallback(
        (tabId: string) => {
            const tab = state.tabs.find(t => t.id === tabId);
            if (tab) {
                setActiveTab(tabId);
                editorRef.current?.setValue(tab.query);
                setFilterText('');
            }
        },
        [state.tabs, setActiveTab]
    );

    const handleTabClose = useCallback(
        (tabId: string) => {
            removeTab(tabId);
        },
        [removeTab]
    );

    const handleFieldChange = useCallback(
        (recordId: string, fieldName: string, newValue: unknown, originalValue: unknown) => {
            if (!activeTab) return;

            const isChanged =
                originalValue === null || originalValue === undefined
                    ? newValue !== null && newValue !== undefined && newValue !== ''
                    : String(originalValue) !== String(newValue ?? '');

            if (isChanged) {
                setModified(activeTab.id, recordId, fieldName, newValue);
            } else {
                clearModified(activeTab.id, recordId, fieldName);
            }
        },
        [activeTab, setModified, clearModified]
    );

    const exportCurrentResults = useCallback(() => {
        if (!activeTab || activeTab.records.length === 0) return;

        const rows: string[] = [];

        const headers = activeTab.columns.map(col => escapeCsvField(col.title));
        rows.push(headers.join(','));

        for (const record of activeTab.records) {
            const row = activeTab.columns.map(col => {
                const value = getValueByPath(record, col.path);
                const formatted = formatCellValue(value, col);
                return escapeCsvField(formatted);
            });
            rows.push(row.join(','));
        }

        const csv = rows.join('\n');
        const filename = getExportFilename(activeTab.objectName);
        downloadCsv(csv, filename);
    }, [activeTab]);

    const handleBulkExport = useCallback(async () => {
        const query = editorRef.current?.getValue().trim() ?? '';

        if (!query) {
            getPlatform().alert('Please enter a SOQL query.');
            return;
        }

        if (!isAuthenticated) {
            getPlatform().alert('Not authenticated. Please authorize via the connection selector.');
            return;
        }

        if (useToolingApi) {
            getPlatform().alert('Bulk export is not supported with Tooling API.');
            return;
        }

        if (bulkExportInProgress) return;

        setBulkExportInProgress(true);

        let id = toast.show('Creating bulk job...', 'loading');
        toastIdRef.current = id;

        try {
            const csv = await executeBulkQueryExport(
                query,
                (jobState, recordCount, totalRecords) => {
                    if (jobState === 'Downloading') {
                        const pct = totalRecords
                            ? ` (${Math.round(((recordCount || 0) / totalRecords) * 100)}%)`
                            : '';
                        toast.update(
                            id,
                            `Downloading: ${recordCount || 0}/${totalRecords || '?'} ${pct}`,
                            'loading'
                        );
                    } else if (jobState === 'InProgress' || jobState === 'UploadComplete') {
                        toast.update(id, `Processing: ${recordCount || 0} records`, 'loading');
                    } else if (jobState === 'Creating job...') {
                        toast.update(id, 'Creating bulk job...', 'loading');
                    }
                },
                includeDeleted
            );

            const objectMatch = query.match(/FROM\s+(\w+)/i);
            const objectName = objectMatch ? objectMatch[1] : 'export';
            const filename = getExportFilename(objectName);

            downloadCsv(csv, filename);
            const rowCount = countCsvDataRows(csv);
            toast.update(id, `Exported ${rowCount.toLocaleString()} records`, 'success');
        } catch (error) {
            toast.update(id, 'Export failed', 'error');
            getPlatform().alert(`Bulk export failed: ${(error as Error).message}`);
        } finally {
            setBulkExportInProgress(false);
            toastIdRef.current = null;
        }
    }, [isAuthenticated, useToolingApi, includeDeleted, bulkExportInProgress, toast]);

    const handleSaveChanges = useCallback(async () => {
        if (!activeTab || activeTab.modifiedRecords.size === 0 || !activeTab.objectName) {
            return;
        }
        if (!isActiveResultConnection(activeTab.connection)) return;

        const id = toast.show('Saving...', 'loading');

        const errors: Array<{ recordId: string; error: string }> = [];

        const updatePromises = Array.from(activeTab.modifiedRecords.entries()).map(
            async ([recordId, fields]) => {
                try {
                    await updateRecord(activeTab.objectName!, recordId, fields);
                    updateRecordData(activeTab.id, recordId, fields);
                } catch (error) {
                    errors.push({ recordId, error: (error as Error).message });
                }
            }
        );

        await Promise.all(updatePromises);

        if (errors.length === 0) {
            clearAllModified(activeTab.id);
            toast.update(id, 'Saved', 'success');
        } else {
            toast.update(id, 'Save Failed', 'error');
            const errorMsg = errors.map(e => `Record ${e.recordId}: ${e.error}`).join('\n');
            getPlatform().alert(`Failed to save some records:\n\n${errorMsg}`);
        }
    }, [activeTab, toast, updateRecordData, clearAllModified]);

    const handleClearChanges = useCallback(() => {
        if (activeTab) {
            clearAllModified(activeTab.id);
        }
    }, [activeTab, clearAllModified]);

    const handleToggleSelection = useCallback(
        (recordId: string) => {
            if (activeTab) toggleRecordSelection(activeTab.id, recordId);
        },
        [activeTab, toggleRecordSelection]
    );

    const handleToggleSelectAll = useCallback(
        (recordIds: string[]) => {
            if (!activeTab) return;
            if (recordIds.length === 0) {
                clearSelection(activeTab.id);
            } else {
                selectAllRecords(activeTab.id, recordIds);
            }
        },
        [activeTab, selectAllRecords, clearSelection]
    );

    const handleDeleteSelected = useCallback(async () => {
        if (!activeTab || activeTab.selectedRecords.size === 0 || !activeTab.objectName) return;

        const count = activeTab.selectedRecords.size;
        const isConfirmed = await getPlatform().confirm(
            `Delete ${count} record(s)? This cannot be undone.`
        );
        if (!isConfirmed) return;
        if (!isActiveResultConnection(activeTab.connection)) return;

        const id = toast.show('Deleting...', 'loading');

        const errors: Array<{ recordId: string; error: string }> = [];
        const succeeded: string[] = [];

        const deletePromises = Array.from(activeTab.selectedRecords).map(async recordId => {
            try {
                await deleteRecord(activeTab.objectName!, recordId);
                succeeded.push(recordId);
            } catch (error) {
                errors.push({ recordId, error: (error as Error).message });
            }
        });

        await Promise.all(deletePromises);

        if (succeeded.length > 0) {
            removeRecords(activeTab.id, succeeded);
        }

        if (errors.length === 0) {
            toast.update(id, 'Deleted', 'success');
        } else {
            toast.update(id, 'Delete Failed', 'error');
            const errorMsg = errors.map(e => `Record ${e.recordId}: ${e.error}`).join('\n');
            getPlatform().alert(`Failed to delete some records:\n\n${errorMsg}`);
        }
    }, [activeTab, toast, removeRecords]);

    const handleLineNumbersChange = useCallback((checked: boolean) => {
        setLineNumbers(checked ? 'on' : 'off');
    }, []);

    const handleWordWrapChange = useCallback((checked: boolean) => {
        setWordWrap(checked ? 'on' : 'off');
    }, []);

    const handleAutocompleteChange = useCallback((checked: boolean) => {
        setAutocomplete(checked ? 'on' : 'off');
    }, []);

    const handleSelectQuery = useCallback((query: string) => {
        editorRef.current?.setValue(query);
    }, []);

    const handleLoadMore = useCallback(() => {
        if (activeTab?.nextRecordsUrl && isActiveResultConnection(activeTab.connection)) {
            loadMore(activeTab.id, activeTab.nextRecordsUrl);
        }
    }, [activeTab, loadMore]);

    const hasResults = activeTab && activeTab.records.length > 0 && !activeTab.error;
    const hasModifications = activeTab && activeTab.modifiedRecords.size > 0;
    const isEditMode = editingEnabled && activeTab?.isEditable;
    // LADR: Rows read through another Connection stay on screen, but nothing can be sent for them
    const isReadOnly =
        !!activeTab &&
        activeTab.records.length > 0 &&
        !isActiveResultConnection(activeTab.connection);
    const canWrite = isEditMode && !isReadOnly;

    // Wait for initial query to be resolved before rendering editor
    if (initialQuery === null) {
        return (
            <div className={styles.queryTab} data-testid="query-tab">
                <div className="card">
                    <div className="card-header">
                        <div className={`card-header-icon ${styles.headerIconQuery}`}>S</div>
                        <h2>SOQL Query</h2>
                    </div>
                    <div className={`card-body ${styles.editorCardBody}`}>
                        <div className={styles.editorPlaceholder} />
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.queryTab} data-testid="query-tab">
            <div
                className={`card ${isResultsCollapsed && !isQueryCollapsed ? styles.editorCardExpanded : ''}`}
            >
                <div className="card-header">
                    <div className={`card-header-icon ${styles.headerIconQuery}`}>S</div>
                    <h2 className="card-collapse-title" onClick={handleToggleQuery}>
                        SOQL Query
                    </h2>
                    <CollapseChevron isOpen={!isQueryCollapsed} onClick={handleToggleQuery} />
                    <QueryHistory ref={historyRef} onSelectQuery={handleSelectQuery} />
                    <ButtonIcon
                        icon="settings"
                        title="Settings"
                        className={styles.settingsBtn}
                        data-testid="query-settings-btn"
                    >
                        <ButtonIconCheckbox
                            checked={useToolingApi}
                            onChange={setUseToolingApi}
                            data-testid="query-tooling-checkbox"
                        >
                            Tooling API
                        </ButtonIconCheckbox>
                        <ButtonIconCheckbox
                            checked={includeDeleted}
                            onChange={setIncludeDeleted}
                            disabled={useToolingApi}
                            data-testid="query-deleted-checkbox"
                        >
                            Include Deleted
                        </ButtonIconCheckbox>
                        <ButtonIconCheckbox
                            checked={lineNumbers === 'on'}
                            onChange={handleLineNumbersChange}
                            data-testid="query-line-numbers-checkbox"
                        >
                            Line Numbers
                        </ButtonIconCheckbox>
                        <ButtonIconCheckbox
                            checked={wordWrap === 'on'}
                            onChange={handleWordWrapChange}
                            data-testid="query-word-wrap-checkbox"
                        >
                            Word Wrap
                        </ButtonIconCheckbox>
                        <ButtonIconCheckbox
                            checked={autocomplete === 'on'}
                            onChange={handleAutocompleteChange}
                            data-testid="query-autocomplete-checkbox"
                        >
                            Autocomplete
                        </ButtonIconCheckbox>
                    </ButtonIcon>
                </div>
                <div className={`card-body ${styles.editorCardBody}`} hidden={isQueryCollapsed}>
                    <QueryEditor
                        ref={editorRef}
                        value={initialQuery}
                        onExecute={runQuery}
                        lineNumbers={lineNumbers}
                        wordWrap={wordWrap}
                        autocomplete={autocomplete}
                        className={styles.editor}
                    />
                    <div className={styles.footer}>
                        <ButtonDropdown
                            label="Query"
                            onClickMain={runQuery}
                            options={[
                                {
                                    label: 'Bulk Export',
                                    disabled: !hasResults || bulkExportInProgress,
                                },
                            ]}
                            onClickOption={() => handleBulkExport()}
                            data-testid="query-execute-btn"
                        />
                    </div>
                </div>
            </div>

            <div
                className={`card ${styles.resultsCard} ${isResultsCollapsed ? styles.resultsCardCollapsed : ''}`}
            >
                <div className="card-header">
                    <div className={`card-header-icon ${styles.headerIconSuccess}`}>Q</div>
                    <h2 className="card-collapse-title" onClick={handleToggleResults}>
                        Results
                    </h2>
                    <CollapseChevron isOpen={!isResultsCollapsed} onClick={handleToggleResults} />
                    <div className={styles.resultsSearch}>
                        <input
                            type="text"
                            className="search-input"
                            placeholder="Filter..."
                            onChange={handleFilterChange}
                            data-testid="query-search-input"
                        />
                    </div>
                    <ButtonIcon
                        icon="verticalDots"
                        title="Options"
                        className={styles.resultsBtn}
                        data-testid="query-results-btn"
                    >
                        <ButtonIconOption
                            disabled={!hasResults}
                            onClick={exportCurrentResults}
                            data-testid="query-export-btn"
                        >
                            Export table
                        </ButtonIconOption>
                        <ButtonIconCheckbox
                            checked={editingEnabled}
                            onChange={setEditingEnabled}
                            data-testid="query-editing-checkbox"
                        >
                            Enable Editing
                        </ButtonIconCheckbox>
                        <ButtonIconOption
                            disabled={!canWrite || !hasModifications}
                            onClick={handleSaveChanges}
                            data-testid="query-save-btn"
                        >
                            Save Changes
                        </ButtonIconOption>
                        <ButtonIconOption
                            disabled={!isEditMode || !hasModifications}
                            onClick={handleClearChanges}
                            data-testid="query-clear-btn"
                        >
                            Clear Changes
                        </ButtonIconOption>
                        <ButtonIconOption
                            disabled={!canWrite || !activeTab?.selectedRecords.size}
                            onClick={handleDeleteSelected}
                            data-testid="query-delete-btn"
                        >
                            Delete Selected ({activeTab?.selectedRecords.size ?? 0})
                        </ButtonIconOption>
                    </ButtonIcon>
                </div>
                <div
                    className={`card-body ${styles.cardBody}`}
                    hidden={isResultsCollapsed}
                    data-testid="query-results"
                >
                    <QueryTabs
                        tabs={state.tabs}
                        activeTabId={state.activeTabId}
                        onTabSelect={handleTabSelect}
                        onTabRefresh={handleTabRefresh}
                        onTabClose={handleTabClose}
                    />
                    {isReadOnly && (
                        <div className={styles.readOnlyNotice} data-testid="query-read-only-notice">
                            {activeTab.connection
                                ? `Read-only: these results are from ${activeTab.connection.label}.`
                                : 'Read-only: the Connection changed while this query ran.'}
                        </div>
                    )}
                    <QueryResults
                        activeTab={activeTab}
                        editingEnabled={editingEnabled}
                        onFieldChange={handleFieldChange}
                        filterText={filterText}
                        onLoadMore={handleLoadMore}
                        isReadOnly={isReadOnly}
                        instanceUrl={
                            activeTab?.connection?.instanceUrl ?? activeConnection?.instanceUrl
                        }
                        selectionEnabled={!!canWrite}
                        selectedRecords={activeTab?.selectedRecords ?? new Set()}
                        onToggleSelection={handleToggleSelection}
                        onToggleSelectAll={handleToggleSelectAll}
                    />
                </div>
            </div>
        </div>
    );
}
