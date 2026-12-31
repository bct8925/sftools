import { useCallback, useRef } from 'react';
import { useConnection } from '../../contexts/ConnectionContext';
import { flattenColumnMetadata, type QueryColumn } from '../../lib/column-utils';
import { executeQueryWithColumns, fetchQueryMore, getObjectDescribe } from '../../api/salesforce';
import { ConnectionRun, isStoppedRead } from '../../api/connection-run';
import type { FieldDescribe, SObject } from '../../types/salesforce';
import { getPlatform } from '../../platform';
import { useToast } from '../../contexts/ToastContext';
import {
    getRequestConnection,
    isActiveResultConnection,
    type ResultConnection,
} from './result-connection';

interface UseQueryExecutionOptions {
    editorRef: React.RefObject<{ getValue(): string } | null>;
    useToolingApi: boolean;
    includeDeleted: boolean;
    setLoading: (tabId: string, loading: boolean) => void;
    setResults: (
        tabId: string,
        results: {
            records: SObject[];
            columns: QueryColumn[];
            totalSize: number;
            done: boolean;
            nextRecordsUrl: string | null;
            objectName: string | null;
            isEditable: boolean;
            fieldDescribe: Record<string, FieldDescribe> | null;
            connection: ResultConnection | null;
        }
    ) => void;
    appendResults: (
        tabId: string,
        results: {
            records: SObject[];
            done: boolean;
            nextRecordsUrl: string | null;
        }
    ) => void;
    setLoadingMore: (tabId: string, isLoadingMore: boolean) => void;
    setError: (tabId: string, error: string) => void;
    findTabByQuery: (query: string) => { id: string; query: string } | undefined;
    setActiveTab: (tabId: string) => void;
    addTab: (query: string) => string;
    normalizeQuery: (query: string) => string;
    setFilterText: (text: string) => void;
    saveToHistory: (
        query: string,
        metadata?: { objectName?: string; totalSize?: number }
    ) => Promise<void>;
}

/**
 * Hook that provides query execution functionality.
 * Extracted from QueryTab to reduce complexity.
 */
export function useQueryExecution(options: UseQueryExecutionOptions) {
    const { isAuthenticated, activeConnection } = useConnection();
    // A ref, so a callback the editor kept from an earlier render still reads the current label
    const labelRef = useRef('');
    labelRef.current = activeConnection?.label ?? '';
    const toast = useToast();
    const activeToastRef = useRef<string | null>(null);
    // The newest run of each tab, which owns that tab's loading state
    const latestRunsRef = useRef(new Map<string, ConnectionRun>());

    // Check if query results are editable
    const isEditable = useCallback((columns: QueryColumn[], objectName: string | null): boolean => {
        const hasIdColumn = columns.some(col => col.path === 'Id');
        if (!hasIdColumn) return false;

        const hasAggregate = columns.some(col => col.aggregate);
        if (hasAggregate) return false;

        if (!objectName) return false;

        return true;
    }, []);

    // Extract columns from record when no metadata
    const extractColumnsFromRecord = useCallback((record: SObject): QueryColumn[] => {
        return Object.keys(record)
            .filter(key => key !== 'attributes')
            .map(key => ({
                title: key,
                path: key,
                aggregate: false,
                isSubquery: false,
            }));
    }, []);

    // Execute query and fetch data
    // Returns success status, object name, and total size if successful
    const fetchQueryData = useCallback(
        async (
            tabId: string,
            query: string
        ): Promise<{ success: boolean; objectName?: string; totalSize?: number }> => {
            options.setLoading(tabId, true);
            if (activeToastRef.current) {
                toast.dismiss(activeToastRef.current);
            }
            const toastId = toast.show('Loading...', 'loading');
            activeToastRef.current = toastId;
            const run = new ConnectionRun();
            latestRunsRef.current.set(tabId, run);
            const connection = getRequestConnection(labelRef.current);

            try {
                const result = await executeQueryWithColumns(
                    query,
                    options.useToolingApi,
                    options.includeDeleted,
                    run
                );

                // Process columns
                let columns: QueryColumn[];
                if (result.columnMetadata.length > 0) {
                    columns = flattenColumnMetadata(result.columnMetadata);
                } else if (result.records.length > 0) {
                    columns = extractColumnsFromRecord(result.records[0]);
                } else {
                    columns = [];
                }

                const canEdit = isEditable(columns, result.entityName);

                // Fetch field metadata if editable
                let fieldDescribe: Record<string, FieldDescribe> | null = null;
                if (canEdit && result.entityName) {
                    try {
                        const describe = await getObjectDescribe(result.entityName, false, run);
                        fieldDescribe = {};
                        for (const field of describe.fields) {
                            fieldDescribe[field.name] = field;
                        }
                    } catch {
                        // Failed to get metadata, disable editing
                    }
                }

                // The catch above also swallows a stopped run
                run.assertActive();

                options.setResults(tabId, {
                    records: result.records,
                    columns,
                    totalSize: result.totalSize,
                    done: result.done,
                    nextRecordsUrl: result.nextRecordsUrl,
                    objectName: result.entityName,
                    isEditable: canEdit && fieldDescribe !== null,
                    fieldDescribe,
                    // A switch part way through leaves it unknown where the rows came from
                    connection: isActiveResultConnection(connection) ? connection : null,
                });

                toast.update(activeToastRef.current!, `${result.totalSize} record(s)`, 'success');
                activeToastRef.current = null;

                // Clear filter
                options.setFilterText('');
                return {
                    success: true,
                    objectName: result.entityName ?? undefined,
                    totalSize: result.totalSize,
                };
            } catch (error) {
                if (isStoppedRead(error)) {
                    toast.dismiss(toastId);
                    if (latestRunsRef.current.get(tabId) === run) options.setLoading(tabId, false);
                    return { success: false };
                }
                options.setError(tabId, (error as Error).message);
                toast.update(activeToastRef.current!, 'Error', 'error');
                activeToastRef.current = null;
                return { success: false };
            }
        },
        [
            options.useToolingApi,
            options.includeDeleted,
            options.setLoading,
            options.setResults,
            options.setError,
            options.setFilterText,
            toast,
            isEditable,
            extractColumnsFromRecord,
        ]
    );

    // Execute query
    const executeQuery = useCallback(async () => {
        const query = options.editorRef.current?.getValue().trim() ?? '';

        if (!query) {
            getPlatform().alert('Please enter a SOQL query.');
            return;
        }

        if (!isAuthenticated) {
            getPlatform().alert('Not authenticated. Please authorize via the connection selector.');
            return;
        }

        const normalized = options.normalizeQuery(query);

        // Check if query already exists as a tab
        const existingTab = options.findTabByQuery(normalized);
        if (existingTab) {
            options.setActiveTab(existingTab.id);
            const result = await fetchQueryData(existingTab.id, query);
            if (result.success) {
                await options.saveToHistory(query, {
                    objectName: result.objectName,
                    totalSize: result.totalSize,
                });
            }
            return;
        }

        // Create new tab
        const tabId = options.addTab(query);
        const result = await fetchQueryData(tabId, query);
        if (result.success) {
            await options.saveToHistory(query, {
                objectName: result.objectName,
                totalSize: result.totalSize,
            });
        }
    }, [
        options.editorRef,
        options.normalizeQuery,
        options.findTabByQuery,
        options.setActiveTab,
        options.addTab,
        options.saveToHistory,
        isAuthenticated,
        fetchQueryData,
    ]);

    // Load more results for paginated query
    const loadMore = useCallback(
        async (tabId: string, nextRecordsUrl: string) => {
            options.setLoadingMore(tabId, true);
            const id = toast.show('Loading more...', 'loading');

            try {
                const result = await fetchQueryMore(nextRecordsUrl);

                options.appendResults(tabId, {
                    records: result.records,
                    done: result.done,
                    nextRecordsUrl: result.nextRecordsUrl,
                });

                toast.dismiss(id);
            } catch (error) {
                options.setLoadingMore(tabId, false);
                if (isStoppedRead(error)) {
                    toast.dismiss(id);
                    return;
                }
                toast.update(id, 'Error loading more', 'error');
            }
        },
        [options.setLoadingMore, options.appendResults, toast]
    );

    return { fetchQueryData, executeQuery, loadMore };
}
