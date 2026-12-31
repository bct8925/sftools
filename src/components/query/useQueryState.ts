// Query Tab State Management with useReducer
import { useReducer, useCallback, useMemo } from 'react';
import type { FieldDescribe, SObject } from '../../types/salesforce';
import type { QueryColumn } from '../../lib/column-utils';
import { isActiveResultConnection, type ResultConnection } from './result-connection';

// Individual query tab state
export interface QueryTabState {
    id: string;
    query: string;
    normalizedQuery: string;
    objectName: string | null;
    records: SObject[];
    columns: QueryColumn[];
    totalSize: number;
    done: boolean;
    nextRecordsUrl: string | null;
    fieldDescribe: Record<string, FieldDescribe> | null;
    modifiedRecords: Map<string, Record<string, unknown>>;
    selectedRecords: Set<string>;
    isEditable: boolean;
    /** Null when there are no rows yet, or the Connection changed while they were read */
    connection: ResultConnection | null;
    isLoading: boolean;
    isLoadingMore: boolean;
    error: string | null;
}

// Overall query state
export interface QueryState {
    tabs: QueryTabState[];
    activeTabId: string | null;
    tabCounter: number;
}

// Action types
export type QueryAction =
    | { type: 'ADD_TAB'; query: string; normalizedQuery: string }
    | { type: 'REMOVE_TAB'; id: string }
    | { type: 'SET_ACTIVE_TAB'; id: string }
    | { type: 'UPDATE_QUERY'; id: string; query: string }
    | { type: 'SET_LOADING'; id: string; isLoading: boolean }
    | { type: 'SET_LOADING_MORE'; id: string; isLoadingMore: boolean }
    | { type: 'SET_ERROR'; id: string; error: string }
    | {
          type: 'SET_RESULTS';
          id: string;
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
    | {
          type: 'APPEND_RESULTS';
          id: string;
          records: SObject[];
          done: boolean;
          nextRecordsUrl: string | null;
      }
    | { type: 'SET_MODIFIED'; id: string; recordId: string; fieldName: string; value: unknown }
    | { type: 'CLEAR_MODIFIED'; id: string; recordId: string; fieldName: string }
    | { type: 'CLEAR_ALL_MODIFIED'; id: string }
    | { type: 'MARK_SAVED'; id: string; recordId: string; fields: Record<string, unknown> }
    | { type: 'TOGGLE_RECORD_SELECTION'; id: string; recordId: string }
    | { type: 'SELECT_ALL_RECORDS'; id: string; recordIds: string[] }
    | { type: 'CLEAR_SELECTION'; id: string }
    | { type: 'REMOVE_RECORDS'; id: string; recordIds: string[] };

// Initial state
const initialState: QueryState = {
    tabs: [],
    activeTabId: null,
    tabCounter: 0,
};

// Normalize query for deduplication
export function normalizeQuery(query: string): string {
    return query.toLowerCase().replace(/\s+/g, ' ').trim();
}

// Reducer function
function queryReducer(state: QueryState, action: QueryAction): QueryState {
    switch (action.type) {
        case 'ADD_TAB': {
            const newId = `query-tab-${state.tabCounter + 1}`;
            const newTab: QueryTabState = {
                id: newId,
                query: action.query,
                normalizedQuery: action.normalizedQuery,
                objectName: null,
                records: [],
                columns: [],
                totalSize: 0,
                done: true,
                nextRecordsUrl: null,
                fieldDescribe: null,
                modifiedRecords: new Map(),
                selectedRecords: new Set(),
                isEditable: false,
                connection: null,
                isLoading: false,
                isLoadingMore: false,
                error: null,
            };
            return {
                ...state,
                tabs: [...state.tabs, newTab],
                activeTabId: newId,
                tabCounter: state.tabCounter + 1,
            };
        }

        case 'REMOVE_TAB': {
            const tabIndex = state.tabs.findIndex(t => t.id === action.id);
            if (tabIndex === -1) return state;

            const newTabs = state.tabs.filter(t => t.id !== action.id);
            let newActiveId = state.activeTabId;

            if (state.activeTabId === action.id) {
                // Set to the last tab if available
                newActiveId = newTabs.length > 0 ? newTabs[newTabs.length - 1].id : null;
            }

            return {
                ...state,
                tabs: newTabs,
                activeTabId: newActiveId,
            };
        }

        case 'SET_ACTIVE_TAB': {
            return {
                ...state,
                activeTabId: action.id,
            };
        }

        case 'UPDATE_QUERY': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id ? { ...tab, query: action.query } : tab
                ),
            };
        }

        case 'SET_LOADING': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id
                        ? {
                              ...tab,
                              isLoading: action.isLoading,
                              error: action.isLoading ? null : tab.error,
                          }
                        : tab
                ),
            };
        }

        case 'SET_LOADING_MORE': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id
                        ? {
                              ...tab,
                              isLoadingMore: action.isLoadingMore,
                          }
                        : tab
                ),
            };
        }

        case 'SET_ERROR': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id
                        ? {
                              ...tab,
                              error: action.error,
                              isLoading: false,
                              records: [],
                              columns: [],
                          }
                        : tab
                ),
            };
        }

        case 'SET_RESULTS': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id
                        ? {
                              ...tab,
                              records: action.records,
                              columns: action.columns,
                              totalSize: action.totalSize,
                              done: action.done,
                              nextRecordsUrl: action.nextRecordsUrl,
                              objectName: action.objectName,
                              isEditable: action.isEditable,
                              fieldDescribe: action.fieldDescribe,
                              connection: action.connection,
                              isLoading: false,
                              error: null,
                              modifiedRecords: new Map(), // Clear modifications on new results
                              selectedRecords: new Set(), // Clear selection on new results
                          }
                        : tab
                ),
            };
        }

        case 'APPEND_RESULTS': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id
                        ? {
                              ...tab,
                              records: [...tab.records, ...action.records],
                              done: action.done,
                              nextRecordsUrl: action.nextRecordsUrl,
                              isLoadingMore: false,
                          }
                        : tab
                ),
            };
        }

        case 'SET_MODIFIED': {
            return {
                ...state,
                tabs: state.tabs.map(tab => {
                    if (tab.id !== action.id) return tab;

                    const newModified = new Map(tab.modifiedRecords);
                    const recordMods = newModified.get(action.recordId) || {};
                    newModified.set(action.recordId, {
                        ...recordMods,
                        [action.fieldName]: action.value,
                    });

                    return { ...tab, modifiedRecords: newModified };
                }),
            };
        }

        case 'CLEAR_MODIFIED': {
            return {
                ...state,
                tabs: state.tabs.map(tab => {
                    if (tab.id !== action.id) return tab;

                    const newModified = new Map(tab.modifiedRecords);
                    const recordMods = newModified.get(action.recordId);
                    if (recordMods) {
                        const { [action.fieldName]: _, ...rest } = recordMods;
                        if (Object.keys(rest).length === 0) {
                            newModified.delete(action.recordId);
                        } else {
                            newModified.set(action.recordId, rest);
                        }
                    }

                    return { ...tab, modifiedRecords: newModified };
                }),
            };
        }

        case 'CLEAR_ALL_MODIFIED': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id ? { ...tab, modifiedRecords: new Map() } : tab
                ),
            };
        }

        case 'MARK_SAVED': {
            return {
                ...state,
                tabs: state.tabs.map(tab => {
                    if (tab.id !== action.id) return tab;

                    const updatedRecords = tab.records.map(record => {
                        if (record.Id === action.recordId) {
                            return { ...record, ...action.fields };
                        }
                        return record;
                    });

                    // A value changed since it was sent is a newer edit, so it stays
                    const unsaved = Object.entries(
                        tab.modifiedRecords.get(action.recordId) ?? {}
                    ).filter(([name, value]) => !Object.is(value, action.fields[name]));
                    const newModified = new Map(tab.modifiedRecords);
                    if (unsaved.length === 0) {
                        newModified.delete(action.recordId);
                    } else {
                        newModified.set(action.recordId, Object.fromEntries(unsaved));
                    }

                    return { ...tab, records: updatedRecords, modifiedRecords: newModified };
                }),
            };
        }

        case 'TOGGLE_RECORD_SELECTION': {
            return {
                ...state,
                tabs: state.tabs.map(tab => {
                    if (tab.id !== action.id) return tab;
                    const next = new Set(tab.selectedRecords);
                    if (next.has(action.recordId)) {
                        next.delete(action.recordId);
                    } else {
                        next.add(action.recordId);
                    }
                    return { ...tab, selectedRecords: next };
                }),
            };
        }

        case 'SELECT_ALL_RECORDS': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id
                        ? { ...tab, selectedRecords: new Set(action.recordIds) }
                        : tab
                ),
            };
        }

        case 'CLEAR_SELECTION': {
            return {
                ...state,
                tabs: state.tabs.map(tab =>
                    tab.id === action.id ? { ...tab, selectedRecords: new Set() } : tab
                ),
            };
        }

        case 'REMOVE_RECORDS': {
            return {
                ...state,
                tabs: state.tabs.map(tab => {
                    if (tab.id !== action.id) return tab;

                    const toRemove = new Set(action.recordIds);
                    const newRecords = tab.records.filter(r => !toRemove.has(String(r.Id)));
                    const removed = tab.records.length - newRecords.length;

                    const newModified = new Map(tab.modifiedRecords);
                    const newSelected = new Set(tab.selectedRecords);
                    for (const recordId of toRemove) {
                        newModified.delete(recordId);
                        newSelected.delete(recordId);
                    }

                    return {
                        ...tab,
                        records: newRecords,
                        totalSize: tab.totalSize - removed,
                        modifiedRecords: newModified,
                        selectedRecords: newSelected,
                    };
                }),
            };
        }

        default:
            return state;
    }
}

// Custom hook for query state management
export function useQueryState() {
    const [state, dispatch] = useReducer(queryReducer, initialState);

    // Derived state
    const activeTab = useMemo(() => {
        return state.tabs.find(t => t.id === state.activeTabId) || null;
    }, [state.tabs, state.activeTabId]);

    // Find tab by normalized query, passing over one whose unsaved changes a new run would lose
    const findTabByQuery = useCallback(
        (normalizedQuery: string) => {
            return state.tabs.find(
                t =>
                    t.normalizedQuery === normalizedQuery &&
                    (t.modifiedRecords.size === 0 || isActiveResultConnection(t.connection))
            );
        },
        [state.tabs]
    );

    // Actions
    const addTab = useCallback(
        (query: string) => {
            const normalized = normalizeQuery(query);
            dispatch({ type: 'ADD_TAB', query, normalizedQuery: normalized });
            return `query-tab-${state.tabCounter + 1}`;
        },
        [state.tabCounter]
    );

    const removeTab = useCallback((id: string) => {
        dispatch({ type: 'REMOVE_TAB', id });
    }, []);

    const setActiveTab = useCallback((id: string) => {
        dispatch({ type: 'SET_ACTIVE_TAB', id });
    }, []);

    const updateQuery = useCallback((id: string, query: string) => {
        dispatch({ type: 'UPDATE_QUERY', id, query });
    }, []);

    const setLoading = useCallback((id: string, isLoading: boolean) => {
        dispatch({ type: 'SET_LOADING', id, isLoading });
    }, []);

    const setLoadingMore = useCallback((id: string, isLoadingMore: boolean) => {
        dispatch({ type: 'SET_LOADING_MORE', id, isLoadingMore });
    }, []);

    const setError = useCallback((id: string, error: string) => {
        dispatch({ type: 'SET_ERROR', id, error });
    }, []);

    const setResults = useCallback(
        (
            id: string,
            data: {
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
        ) => {
            dispatch({ type: 'SET_RESULTS', id, ...data });
        },
        []
    );

    const appendResults = useCallback(
        (
            id: string,
            data: {
                records: SObject[];
                done: boolean;
                nextRecordsUrl: string | null;
            }
        ) => {
            dispatch({ type: 'APPEND_RESULTS', id, ...data });
        },
        []
    );

    const setModified = useCallback(
        (id: string, recordId: string, fieldName: string, value: unknown) => {
            dispatch({ type: 'SET_MODIFIED', id, recordId, fieldName, value });
        },
        []
    );

    const clearModified = useCallback((id: string, recordId: string, fieldName: string) => {
        dispatch({ type: 'CLEAR_MODIFIED', id, recordId, fieldName });
    }, []);

    const clearAllModified = useCallback((id: string) => {
        dispatch({ type: 'CLEAR_ALL_MODIFIED', id });
    }, []);

    const markSaved = useCallback(
        (id: string, recordId: string, fields: Record<string, unknown>) => {
            dispatch({ type: 'MARK_SAVED', id, recordId, fields });
        },
        []
    );

    const toggleRecordSelection = useCallback((id: string, recordId: string) => {
        dispatch({ type: 'TOGGLE_RECORD_SELECTION', id, recordId });
    }, []);

    const selectAllRecords = useCallback((id: string, recordIds: string[]) => {
        dispatch({ type: 'SELECT_ALL_RECORDS', id, recordIds });
    }, []);

    const clearSelection = useCallback((id: string) => {
        dispatch({ type: 'CLEAR_SELECTION', id });
    }, []);

    const removeRecords = useCallback((id: string, recordIds: string[]) => {
        dispatch({ type: 'REMOVE_RECORDS', id, recordIds });
    }, []);

    return {
        state,
        activeTab,
        findTabByQuery,
        addTab,
        removeTab,
        setActiveTab,
        updateQuery,
        setLoading,
        setLoadingMore,
        setError,
        setResults,
        appendResults,
        setModified,
        clearModified,
        clearAllModified,
        markSaved,
        toggleRecordSelection,
        selectAllRecords,
        clearSelection,
        removeRecords,
    };
}
