// OAuth token type. DPoP tokens are bound to the extension's key and need a proof per request.
export type TokenType = 'Bearer' | 'DPoP';

/**
 * Session type the user picks for sign-in. Legacy is the sign-in from before DPoP: it never
 * asks for Salesforce site access, uses the code flow only through the proxy, and otherwise
 * the implicit flow. Its tokens are Bearer.
 */
export type SessionType = TokenType | 'Legacy';

// Salesforce Connection
export interface SalesforceConnection {
    id: string;
    label: string;
    instanceUrl: string;
    loginDomain: string;
    accessToken: string;
    refreshToken: string | null;
    /** Token scheme; absent means Bearer (connections made before DPoP) */
    tokenType?: TokenType;
    /**
     * Session type the user asked for; absent means DPoP (the default). Bearer gives up
     * token binding but works with the streaming APIs, which don't accept DPoP yet.
     * Legacy skips Salesforce site access (proxy or implicit flow only).
     * Takes effect at the next authorization; tokenType is what Salesforce issued.
     */
    sessionType?: SessionType;
    clientId: string | null;
    createdAt: number;
    lastUsedAt: number;
    /** VS Code only: this is the sf CLI default org (target-org) for the workspace */
    isDefault?: boolean;
    /** VS Code only: sf CLI username the connection was read from */
    username?: string;
}

// Query Results
export interface QueryResult<T = SObject> {
    totalSize: number;
    done: boolean;
    records: T[];
    nextRecordsUrl?: string;
}

export interface ColumnMetadata {
    columnName: string;
    displayName: string;
    aggregate: boolean;
    joinColumns?: ColumnMetadata[];
}

// Generic SObject
export interface SObject {
    Id: string;
    attributes?: {
        type: string;
        url: string;
    };
    [key: string]: unknown;
}

// Describe Global Results
export interface DescribeGlobalResult {
    encoding: string;
    maxBatchSize: number;
    sobjects: SObjectDescribe[];
}

export interface SObjectDescribe {
    name: string;
    label: string;
    labelPlural: string;
    keyPrefix: string | null;
    custom: boolean;
    customSetting: boolean;
    queryable: boolean;
    createable: boolean;
    updateable: boolean;
    deletable: boolean;
    searchable: boolean;
}

// Object Describe Results
export interface ObjectDescribeResult {
    name: string;
    label: string;
    fields: FieldDescribe[];
    childRelationships: ChildRelationship[];
    recordTypeInfos: RecordTypeInfo[];
}

export interface FieldDescribe {
    name: string;
    label: string;
    type: FieldType;
    length: number;
    precision: number;
    scale: number;
    nillable: boolean;
    updateable: boolean;
    createable: boolean;
    calculated: boolean;
    nameField: boolean;
    referenceTo: string[];
    relationshipName: string | null;
    picklistValues?: PicklistValue[];
    defaultValue?: unknown;
    inlineHelpText: string | null;
    description: string | null;
    externalId: boolean;
    unique: boolean;
    autoNumber: boolean;
}

export type FieldType =
    | 'string'
    | 'boolean'
    | 'int'
    | 'double'
    | 'date'
    | 'datetime'
    | 'time'
    | 'currency'
    | 'percent'
    | 'phone'
    | 'email'
    | 'url'
    | 'textarea'
    | 'picklist'
    | 'multipicklist'
    | 'combobox'
    | 'reference'
    | 'id'
    | 'base64'
    | 'address'
    | 'location'
    | 'encryptedstring'
    | 'html';

export interface PicklistValue {
    value: string;
    label: string;
    active: boolean;
    defaultValue: boolean;
}

export interface ChildRelationship {
    relationshipName: string | null;
    childSObject: string;
    field: string;
}

export interface RecordTypeInfo {
    recordTypeId: string;
    name: string;
    available: boolean;
    master: boolean;
}

// Bulk Ingest API v2
export type BulkIngestOperation = 'insert' | 'update' | 'upsert' | 'delete';

export type BulkIngestJobState =
    | 'Open'
    | 'UploadComplete'
    | 'InProgress'
    | 'JobComplete'
    | 'Failed'
    | 'Aborted';

export interface BulkIngestJob {
    id: string;
    operation: BulkIngestOperation;
    object: string;
    state: BulkIngestJobState;
    contentUrl?: string;
    externalIdFieldName?: string;
    numberRecordsProcessed?: number;
    numberRecordsFailed?: number;
    errorMessage?: string;
    totalProcessingTime?: number;
}

export interface BulkDeleteFailure {
    id: string;
    message: string;
}

export interface BulkDeleteResult {
    deletedCount: number;
    /** Rows that Salesforce didn't confirm as deleted */
    failures: BulkDeleteFailure[];
}

export interface BulkIngestResults {
    successCsv: string;
    failureCsv: string;
    unprocessedCsv: string;
    successCount: number;
    failureCount: number;
    unprocessedCount: number;
}

export type DataImportStatus = 'complete' | 'partly-complete' | 'cancelled' | 'failed';

/** How a Data Import ended, with the results collected up to then */
export interface DataImportOutcome extends BulkIngestResults {
    status: DataImportStatus;
    jobCount: number;
    finishedJobCount: number;
    /** Rows Salesforce was never asked to process */
    notSentCount: number;
    /** Rows sent for processing that no result file accounts for */
    unknownCount: number;
    problems: string[];
}

export interface ColumnMapping {
    csvHeader: string;
    csvIndex: number;
    fieldApiName: string | null;
    included: boolean;
    mappingSource: 'api-name' | 'label' | 'manual' | 'none';
}

// Apex Execution
export interface ApexExecutionResult {
    success: boolean;
    compiled: boolean;
    compileProblem: string | null;
    exceptionMessage: string | null;
    exceptionStackTrace: string | null;
    line: number;
    column: number;
}

// REST API Response
export interface RestApiResponse<T = unknown> {
    success: boolean;
    status: number;
    statusText: string;
    error?: string;
    data: T;
    raw: string;
}

// Flow Definition
export interface FlowDefinition {
    Id: string;
    DeveloperName: string;
    ActiveVersionId: string | null;
    LatestVersionId: string;
    VersionNumber: number;
}

export interface FlowVersion {
    Id: string;
    VersionNumber: number;
    Status: string;
}

// User Info
export interface UserInfo {
    user_id: string;
    organization_id: string;
    preferred_username: string;
    nickname: string;
    name: string;
    email: string;
    email_verified: boolean;
}
