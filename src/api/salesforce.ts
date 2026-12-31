// Salesforce Service Module
// All Salesforce API operations for the application

import type {
    SObject,
    QueryResult,
    ApexExecutionResult,
    ColumnMetadata,
    FieldDescribe,
    RestApiResponse,
    FlowDefinition,
    FlowVersion,
    BulkDeleteResult,
} from '../types/salesforce';
import { API_VERSION } from './constants';
import { bulkDeleteTooling } from './bulk-delete';
import { ConnectionRun } from './connection-run';
import { forgetObjectDescribe, getObjectDescribe } from './describe-cache';
import { salesforceRequest } from './salesforce-request';
import { ensureTraceFlag, getLatestAnonymousLog } from './debug-logs';

// ============================================================
// Query Utilities
// ============================================================

/**
 * Escape special characters for SOQL LIKE clauses
 * Handles single quotes (for string literals) and LIKE wildcards
 */
function escapeSoql(str: string): string {
    return str
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/%/g, '\\%')
        .replace(/_/g, '\\_');
}

// ============================================================
// Describes (Re-exports)
// ============================================================

export {
    getGlobalDescribe,
    getObjectDescribe,
    clearDescribeCache,
    migrateDescribeCache,
} from './describe-cache';

// ============================================================
// User & Session
// ============================================================

interface ChatterUser {
    id: string;
    name: string;
}

/**
 * Get current user ID
 */
export async function getCurrentUserId(run?: ConnectionRun): Promise<string> {
    const response = await salesforceRequest<ChatterUser>(
        `/services/data/v${API_VERSION}/chatter/users/me`,
        { run }
    );
    if (!response.json) {
        throw new Error('No user data returned from API');
    }
    return response.json.id;
}

// ============================================================
// Apex Execution
// ============================================================

export interface ExecuteAnonymousResult {
    execution: ApexExecutionResult;
    debugLog: string | null;
}

/**
 * Execute anonymous Apex code
 * When debug is true, sets up trace flags and retrieves the debug log.
 * When debug is false (default), skips trace flag setup and log retrieval for faster execution.
 * Switching org stops the run before its next step.
 */
export async function executeAnonymousApex(
    apexCode: string,
    onProgress?: (message: string) => void,
    debug = false
): Promise<ExecuteAnonymousResult> {
    // Apex can change anything, though it is sent as a GET
    const run = new ConnectionRun({ changesData: true });
    if (debug) {
        // Step 1: Setup trace flag
        onProgress?.('Setting up trace...');
        const userId = await getCurrentUserId(run);
        await ensureTraceFlag(userId, run);
    }

    // Step 2: Execute the apex
    onProgress?.('Executing...');
    const encodedCode = encodeURIComponent(apexCode);
    const response = await salesforceRequest<ApexExecutionResult>(
        `/services/data/v${API_VERSION}/tooling/executeAnonymous/?anonymousBody=${encodedCode}`,
        { run }
    );
    const execution = response.json;

    if (!execution) {
        throw new Error('No execution result returned from API');
    }

    // Step 3: Get debug log (only if debug mode and execution compiled)
    let debugLog: string | null = null;
    if (debug && execution.compiled) {
        onProgress?.('Fetching log...');
        await new Promise(resolve => setTimeout(resolve, 500));
        debugLog = await getLatestAnonymousLog(run);
    }

    return { execution, debugLog };
}

export interface QueryWithColumnsResult {
    records: SObject[];
    totalSize: number;
    done: boolean;
    nextRecordsUrl: string | null;
    columnMetadata: ColumnMetadata[];
    entityName: string | null;
}

export interface QueryMoreResult {
    records: SObject[];
    done: boolean;
    nextRecordsUrl: string | null;
}

/**
 * Execute a SOQL query with column metadata
 * Fetches column metadata first, then query results
 */
export async function executeQueryWithColumns(
    soql: string,
    useToolingApi = false,
    includeDeleted = false,
    run = new ConnectionRun()
): Promise<QueryWithColumnsResult> {
    const encodedQuery = encodeURIComponent(soql);
    const apiPath = useToolingApi ? 'tooling/query' : includeDeleted ? 'queryAll' : 'query';
    const baseUrl = `/services/data/v${API_VERSION}/${apiPath}/?q=${encodedQuery}`;

    // NOTE: These requests are intentionally sequential, not parallel.
    // The columns request acts as a validation gate — if the SOQL is invalid,
    // we get the error from this lightweight call before running the full data query.
    // This also ensures error messages come from the columns endpoint, which is consistent.
    const columnsResponse = await salesforceRequest<{
        columnMetadata?: ColumnMetadata[];
        entityName?: string;
    }>(`${baseUrl}&columns=true`, { run });
    const columnData = columnsResponse.json ?? { columnMetadata: [], entityName: null };

    // Only proceed with data request if columns request succeeded
    const dataResponse = await salesforceRequest<QueryResult>(`${baseUrl}`, { run });
    const queryData = dataResponse.json ?? { records: [], totalSize: 0, done: true };

    return {
        records: queryData.records ?? [],
        totalSize: queryData.totalSize ?? 0,
        done: queryData.done ?? true,
        nextRecordsUrl: queryData.nextRecordsUrl ?? null,
        columnMetadata: columnData.columnMetadata ?? [],
        entityName: columnData.entityName ?? null,
    };
}

/**
 * Fetch more results from a paginated query using nextRecordsUrl
 */
export async function fetchQueryMore(nextRecordsUrl: string): Promise<QueryMoreResult> {
    const response = await salesforceRequest<QueryResult>(nextRecordsUrl);
    const data = response.json;

    return {
        records: data?.records ?? [],
        done: data?.done ?? true,
        nextRecordsUrl: data?.nextRecordsUrl ?? null,
    };
}

// ============================================================
// SObject Operations
// ============================================================

export interface RecordWithRelationships {
    record: SObject;
    nameFieldMap: Record<string, string>;
}

/**
 * Get a single record with relationship names included
 */
export async function getRecordWithRelationships(
    objectType: string,
    recordId: string,
    fields: FieldDescribe[]
): Promise<RecordWithRelationships> {
    const run = new ConnectionRun();

    // Collect unique referenced object types
    const referencedTypes = new Set<string>();
    for (const field of fields) {
        if (field.type === 'reference' && field.referenceTo?.length > 0) {
            referencedTypes.add(field.referenceTo[0]);
        }
    }

    // Get describes for all referenced types to find their name fields
    const nameFieldMap: Record<string, string> = {};
    if (referencedTypes.size > 0) {
        const describes = await Promise.all(
            [...referencedTypes].map(type => getObjectDescribe(type, false, run).catch(() => null))
        );

        [...referencedTypes].forEach((type, index) => {
            const describe = describes[index];
            if (describe) {
                const nameField = describe.fields.find(f => f.nameField);
                // Only set if a name field exists; don't default to 'Name'
                if (nameField) {
                    nameFieldMap[type] = nameField.name;
                }
            }
        });
    }

    // Build field list including relationship name fields
    const fieldNames = ['Id'];
    for (const field of fields) {
        if (field.name === 'Id') continue;
        fieldNames.push(field.name);

        if (field.type === 'reference' && field.relationshipName && field.referenceTo?.length > 0) {
            const refType = field.referenceTo[0];
            const nameField = nameFieldMap[refType];
            // Only include relationship field if the referenced object has a name field
            if (nameField) {
                fieldNames.push(`${field.relationshipName}.${nameField}`);
            }
        }
    }

    const soql = `SELECT ${fieldNames.join(', ')} FROM ${objectType} WHERE Id = '${recordId}'`;
    const response = await salesforceRequest<QueryResult>(
        `/services/data/v${API_VERSION}/query/?q=${encodeURIComponent(soql)}`,
        { run }
    );

    if (!response.json?.records || response.json.records.length === 0) {
        throw new Error('Record not found');
    }

    return { record: response.json.records[0], nameFieldMap };
}

/**
 * Update a record
 */
export async function updateRecord(
    objectType: string,
    recordId: string,
    fields: Record<string, unknown>
): Promise<void> {
    await salesforceRequest(`/services/data/v${API_VERSION}/sobjects/${objectType}/${recordId}`, {
        method: 'PATCH',
        body: JSON.stringify(fields),
    });
}

/**
 * Delete a record. One that is already gone counts as deleted.
 */
export async function deleteRecord(objectType: string, recordId: string): Promise<void> {
    await salesforceRequest(`/services/data/v${API_VERSION}/sobjects/${objectType}/${recordId}`, {
        method: 'DELETE',
        allowNotFound: true,
    });
}

/**
 * Execute a generic REST API request
 * Returns raw response data for the REST API explorer
 */
export async function executeRestRequest(
    endpoint: string,
    method: string,
    body: string | null = null
): Promise<RestApiResponse> {
    const run = new ConnectionRun();
    const response = await run.send(endpoint, {
        method,
        headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
        },
        body: body ?? undefined,
    });
    run.assertActive();

    let data: unknown = response.data;
    try {
        data = JSON.parse(response.data ?? '');
    } catch {
        // Keep as raw string if not JSON
    }

    return {
        success: response.success,
        status: response.status,
        statusText: response.statusText ?? '',
        error: response.error ?? undefined,
        data,
        raw: response.data ?? '',
    };
}

// ============================================================
// Streaming Channels - Re-exported from streaming.ts
// ============================================================

// Re-exports for backward compatibility
export {
    getEventChannels,
    getPushTopics,
    getAllStreamingChannels,
    publishPlatformEvent,
    type StreamingChannels,
    type PublishEventResult,
} from './streaming';

// ============================================================
// Utils Tab - API Helpers
// ============================================================

// Re-export debug log functions for backward compatibility
export {
    getDebugLogStats,
    deleteDebugLogs,
    deleteAllDebugLogs,
    enableTraceFlagForUser,
    deleteAllTraceFlags,
    type DebugLogStats,
} from './debug-logs';

interface User {
    Id: string;
    Name: string;
    Username: string;
}

/**
 * Search users by name or username
 */
export async function searchUsers(searchTerm: string): Promise<User[]> {
    const escaped = escapeSoql(searchTerm);
    const query = encodeURIComponent(
        `SELECT Id, Name, Username FROM User WHERE (Name LIKE '%${escaped}%' OR Username LIKE '%${escaped}%') AND IsActive = true ORDER BY Name LIMIT 10`
    );
    const response = await salesforceRequest<QueryResult<User>>(
        `/services/data/v${API_VERSION}/query/?q=${query}`
    );
    return response.json?.records ?? [];
}

/**
 * Search flows by name
 */
export async function searchFlows(searchTerm: string): Promise<FlowDefinition[]> {
    const escaped = escapeSoql(searchTerm);
    const query = encodeURIComponent(
        `SELECT Id, DeveloperName, ActiveVersionId FROM FlowDefinition WHERE DeveloperName LIKE '%${escaped}%' ORDER BY DeveloperName LIMIT 10`
    );
    const response = await salesforceRequest<QueryResult<FlowDefinition>>(
        `/services/data/v${API_VERSION}/tooling/query/?q=${query}`
    );
    return response.json?.records ?? [];
}

/**
 * Get all versions of a flow
 */
export async function getFlowVersions(flowDefinitionId: string): Promise<FlowVersion[]> {
    const query = encodeURIComponent(
        `SELECT Id, VersionNumber, Status, Description FROM Flow WHERE DefinitionId = '${flowDefinitionId}' ORDER BY VersionNumber DESC`
    );
    const response = await salesforceRequest<QueryResult<FlowVersion>>(
        `/services/data/v${API_VERSION}/tooling/query/?q=${query}`
    );
    return response.json?.records ?? [];
}

/**
 * Delete inactive flow versions
 */
export async function deleteInactiveFlowVersions(versionIds: string[]): Promise<BulkDeleteResult> {
    return bulkDeleteTooling('Flow', versionIds, new ConnectionRun());
}

// ============================================================
// Bulk API v2 - Query Export (Re-exports)
// ============================================================

export {
    createBulkQueryJob,
    getBulkQueryJobStatus,
    getBulkQueryResults,
    abortBulkQueryJob,
    executeBulkQueryExport,
    type BulkQueryJob,
} from './bulk-query';

// ============================================================
// Bulk API v2 - Ingest (Re-exports)
// ============================================================

export {
    createBulkIngestJob,
    uploadBulkIngestData,
    closeBulkIngestJob,
    getBulkIngestJobStatus,
    getBulkIngestSuccessResults,
    getBulkIngestFailedResults,
    getBulkIngestUnprocessedResults,
    abortBulkIngestJob,
    executeBulkIngest,
} from './bulk-ingest';

// ============================================================
// Formula Field Editor
// ============================================================

interface CustomField {
    Id: string;
    FullName: string;
    Metadata: {
        formula?: string;
        [key: string]: unknown;
    };
}

export interface FormulaFieldMetadata {
    id: string;
    formula: string;
    fullName: string;
    metadata: CustomField['Metadata'];
}

/**
 * Get formula field metadata from Tooling API
 */
export async function getFormulaFieldMetadata(
    objectType: string,
    fieldName: string
): Promise<FormulaFieldMetadata> {
    // Query the CustomField via Tooling API
    const query = encodeURIComponent(
        `SELECT Id, FullName, Metadata FROM CustomField WHERE TableEnumOrId = '${objectType}' AND DeveloperName = '${fieldName.replace(/__c$/, '')}'`
    );
    const response = await salesforceRequest<QueryResult<CustomField>>(
        `/services/data/v${API_VERSION}/tooling/query/?q=${query}`
    );

    if (!response.json?.records || response.json.records.length === 0) {
        throw new Error('Formula field not found');
    }

    const record = response.json.records[0];
    return {
        id: record.Id,
        formula: record.Metadata?.formula ?? '',
        fullName: record.FullName,
        metadata: record.Metadata,
    };
}

/**
 * Update formula field via Tooling API
 */
export async function updateFormulaField(
    objectType: string,
    fieldId: string,
    formula: string,
    existingMetadata: CustomField['Metadata']
): Promise<void> {
    // Update only the formula property, preserve other metadata
    const updatedMetadata = {
        ...existingMetadata,
        formula,
    };

    const run = new ConnectionRun();
    try {
        await salesforceRequest(
            `/services/data/v${API_VERSION}/tooling/sobjects/CustomField/${fieldId}`,
            {
                run,
                method: 'PATCH',
                body: JSON.stringify({
                    Metadata: updatedMetadata,
                }),
            }
        );
    } finally {
        // Also after an error: Salesforce may have saved the formula before the org switch or timeout
        await forgetObjectDescribe(objectType, run.connectionId);
    }
}
