// SOQL Autocomplete for Query Tab
// Editor-agnostic: produces neutral CompletionSuggestions that the Monaco editor (Chrome)
// and the VS Code extension each map to their own completion items.
import { parseQuery } from '@jetstreamapp/soql-parser-js';
import type { CompletionKind, CompletionSource, CompletionSuggestion } from '../lib/completion';
import type { FieldDescribe, ObjectDescribeResult, SObjectDescribe } from '../types/salesforce';
import { isStoppedRead } from './connection-run';
import { getGlobalDescribe, getObjectDescribe } from './describe-cache';

// How long to leave a describe that failed before asking for it again
const RETRY_DELAY_MS = 30_000;

// Module state. It holds no describes: the describe cache answers repeat calls from memory,
// so a refresh anywhere reaches the next suggestion.
interface AutocompleteState {
    active: boolean;
    /** Last FROM object that could be read, since a half-typed query often can't be parsed */
    fromObject: string | null;
    /** When each describe last failed, so that a wrong name isn't asked for on every keystroke */
    failedAt: Map<string, number>;
}

const state: AutocompleteState = {
    active: false,
    fromObject: null,
    failedAt: new Map(),
};

// SOQL Keywords
interface KeywordDefinition {
    name: string;
    description: string;
}

interface FunctionDefinition {
    name: string;
    signature: string;
    description: string;
}

const SOQL_KEYWORDS: KeywordDefinition[] = [
    { name: 'SELECT', description: 'Select fields to return' },
    { name: 'FROM', description: 'Specify the object to query' },
    { name: 'WHERE', description: 'Filter results' },
    { name: 'AND', description: 'Combine conditions (all must be true)' },
    { name: 'OR', description: 'Combine conditions (any can be true)' },
    { name: 'NOT', description: 'Negate a condition' },
    { name: 'IN', description: 'Match any value in a list' },
    { name: 'NOT IN', description: 'Exclude values in a list' },
    { name: 'LIKE', description: 'Pattern matching with wildcards' },
    { name: 'ORDER BY', description: 'Sort results' },
    { name: 'GROUP BY', description: 'Group results for aggregation' },
    { name: 'HAVING', description: 'Filter grouped results' },
    { name: 'LIMIT', description: 'Maximum number of records' },
    { name: 'OFFSET', description: 'Skip records for pagination' },
    { name: 'ASC', description: 'Sort ascending' },
    { name: 'DESC', description: 'Sort descending' },
    { name: 'NULLS FIRST', description: 'Put null values first' },
    { name: 'NULLS LAST', description: 'Put null values last' },
    { name: 'TRUE', description: 'Boolean true' },
    { name: 'FALSE', description: 'Boolean false' },
    { name: 'null', description: 'Null value' },
    { name: 'INCLUDES', description: 'Multi-select picklist contains value' },
    { name: 'EXCLUDES', description: 'Multi-select picklist excludes value' },
];

// Aggregate functions
const AGGREGATE_FUNCTIONS: FunctionDefinition[] = [
    { name: 'COUNT', signature: 'COUNT()', description: 'Count of records' },
    { name: 'COUNT', signature: 'COUNT(field)', description: 'Count of non-null values' },
    {
        name: 'COUNT_DISTINCT',
        signature: 'COUNT_DISTINCT(field)',
        description: 'Count of unique values',
    },
    { name: 'SUM', signature: 'SUM(field)', description: 'Sum of numeric values' },
    { name: 'AVG', signature: 'AVG(field)', description: 'Average of numeric values' },
    { name: 'MIN', signature: 'MIN(field)', description: 'Minimum value' },
    { name: 'MAX', signature: 'MAX(field)', description: 'Maximum value' },
];

// Universal fields that exist on all SObjects
const UNIVERSAL_FIELDS: FieldDescribe[] = [
    {
        name: 'Id',
        label: 'Record ID',
        type: 'id',
        calculated: false,
        nillable: false,
        updateable: false,
        createable: false,
    } as FieldDescribe,
    {
        name: 'Name',
        label: 'Name',
        type: 'string',
        calculated: false,
        nillable: false,
        updateable: true,
        createable: true,
    } as FieldDescribe,
];

// Date literals
const DATE_LITERALS: KeywordDefinition[] = [
    { name: 'TODAY', description: 'Current date' },
    { name: 'YESTERDAY', description: 'Previous day' },
    { name: 'TOMORROW', description: 'Next day' },
    { name: 'LAST_WEEK', description: 'Previous week' },
    { name: 'THIS_WEEK', description: 'Current week' },
    { name: 'NEXT_WEEK', description: 'Next week' },
    { name: 'LAST_MONTH', description: 'Previous month' },
    { name: 'THIS_MONTH', description: 'Current month' },
    { name: 'NEXT_MONTH', description: 'Next month' },
    { name: 'LAST_QUARTER', description: 'Previous quarter' },
    { name: 'THIS_QUARTER', description: 'Current quarter' },
    { name: 'NEXT_QUARTER', description: 'Next quarter' },
    { name: 'LAST_YEAR', description: 'Previous year' },
    { name: 'THIS_YEAR', description: 'Current year' },
    { name: 'NEXT_YEAR', description: 'Next year' },
    { name: 'LAST_N_DAYS:n', description: 'Last n days (replace n with number)' },
    { name: 'NEXT_N_DAYS:n', description: 'Next n days (replace n with number)' },
    { name: 'LAST_N_WEEKS:n', description: 'Last n weeks' },
    { name: 'NEXT_N_WEEKS:n', description: 'Next n weeks' },
    { name: 'LAST_N_MONTHS:n', description: 'Last n months' },
    { name: 'NEXT_N_MONTHS:n', description: 'Next n months' },
];

// Parse SOQL query with error handling
function parseSOQL(text: string): { sObject?: string } | null {
    try {
        return parseQuery(text, { allowPartialQuery: true });
    } catch {
        return null;
    }
}

// Extract FROM object
function extractFromObject(text: string): string | null {
    const parsed = parseSOQL(text);
    if (parsed?.sObject) {
        return parsed.sObject;
    }
    return null;
}

// Detect which clause the cursor is in
function detectClause(text: string, offset: number): string {
    const textBeforeCursor = text.substring(0, offset).toUpperCase();

    // Use regex to find clause keywords with word boundaries (handles newlines and varied whitespace)
    const clausePatterns: { name: string; pattern: RegExp }[] = [
        { name: 'SELECT', pattern: /\bSELECT\b/g },
        { name: 'FROM', pattern: /\bFROM\b/g },
        { name: 'WHERE', pattern: /\bWHERE\b/g },
        { name: 'ORDER BY', pattern: /\bORDER\s+BY\b/g },
        { name: 'GROUP BY', pattern: /\bGROUP\s+BY\b/g },
        { name: 'HAVING', pattern: /\bHAVING\b/g },
        { name: 'LIMIT', pattern: /\bLIMIT\b/g },
        { name: 'OFFSET', pattern: /\bOFFSET\b/g },
    ];

    // Find the last occurrence of each clause keyword
    let currentClause = 'SELECT';
    let maxIndex = -1;

    for (const { name, pattern } of clausePatterns) {
        let match;
        let lastIndex = -1;
        // Reset regex lastIndex to ensure fresh search
        pattern.lastIndex = 0;
        while ((match = pattern.exec(textBeforeCursor)) !== null) {
            lastIndex = match.index;
        }
        if (lastIndex > maxIndex) {
            maxIndex = lastIndex;
            currentClause = name;
        }
    }

    return currentClause;
}

const WORD_CHAR = /\w/;
const WHITESPACE = /\s/;

// Extract dot chain from current position (e.g., "Account.Owner." -> ["Account", "Owner"]).
// Scans backwards from the cursor in linear time. A regex anchored with `$` here
// backtracks quadratically on long lines (a 100k-character line took seconds).
function extractDotChain(text: string, offset: number): string[] | null {
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;

    // Skip trailing whitespace, then require the dot that triggered completion
    let end = offset;
    while (end > lineStart && WHITESPACE.test(text[end - 1])) end--;
    if (end === lineStart || text[end - 1] !== '.') return null;
    const chainEnd = end - 1;

    // Walk back over the chain itself (word characters and dots)
    let start = chainEnd;
    while (start > lineStart && (WORD_CHAR.test(text[start - 1]) || text[start - 1] === '.')) {
        start--;
    }

    // An empty segment ("a..b") breaks the chain; keep only what follows the last break
    const parts = text.substring(start, chainEnd).split('.');
    const lastEmpty = parts.lastIndexOf('');
    const chain = parts.slice(lastEmpty + 1);
    return chain.length > 0 ? chain : null;
}

// Map field types to completion item kinds
function getCompletionKind(field: FieldDescribe): CompletionKind {
    if (field.calculated) {
        return 'constant';
    }
    if (field.type === 'reference') {
        return 'reference';
    }
    if (field.type === 'boolean') {
        return 'value';
    }
    if (field.type === 'picklist' || field.type === 'multipicklist') {
        return 'enum';
    }
    if (field.type === 'id') {
        return 'keyword';
    }
    if (['int', 'double', 'currency', 'percent'].includes(field.type)) {
        return 'unit';
    }
    if (['date', 'datetime', 'time'].includes(field.type)) {
        return 'event';
    }
    return 'field';
}

// Load a describe for suggestions, which go on without it when it fails
async function loadDescribe<T>(name: string, load: () => Promise<T>): Promise<T | null> {
    const { failedAt } = state;
    if (Date.now() - (failedAt.get(name) ?? -Infinity) < RETRY_DELAY_MS) return null;

    try {
        return await load();
    } catch (error) {
        // The user switched org, so nothing is wrong with this object
        if (isStoppedRead(error)) return null;

        console.error(`Failed to load ${name} describe:`, error);
        failedAt.set(name, Date.now());
        return null;
    }
}

function describeObject(objectName: string): Promise<ObjectDescribeResult | null> {
    return loadDescribe(objectName, () => getObjectDescribe(objectName));
}

async function getObjects(): Promise<SObjectDescribe[]> {
    const describe = await loadDescribe('global', () => getGlobalDescribe());
    return describe?.sobjects ?? [];
}

// Map a FROM name to the org's spelling of it. Returns null for a name that is only the
// start of a known object (the user is still typing it, e.g. "Acc"), so each keystroke
// doesn't fire a describe request. Unknown names are passed through, since the cached
// global describe may predate a newly created object.
async function resolveObjectName(objectName: string): Promise<string | null> {
    const lower = objectName.toLowerCase();
    let isPrefix = false;
    for (const obj of await getObjects()) {
        const name = obj.name.toLowerCase();
        if (name === lower) return obj.name;
        if (name.startsWith(lower)) isPrefix = true;
    }
    return isPrefix ? null : objectName;
}

// Resolve a relationship chain to get the target object. Related objects are described only
// when the user traverses into them: describing every lookup target up front (hundreds for
// objects like Task) froze the extension.
async function resolveRelationshipChain(
    baseObject: string,
    chain: string[]
): Promise<string | null> {
    let currentObject = baseObject;

    for (const relationshipName of chain) {
        const describe = await describeObject(currentObject);
        const field = describe?.fields.find(
            f => f.relationshipName?.toLowerCase() === relationshipName.toLowerCase()
        );
        if (!field?.referenceTo?.length) return null;

        currentObject = field.referenceTo[0];
    }

    return currentObject;
}

// Build field suggestions
function buildFieldSuggestions(
    fields: FieldDescribe[],
    sortPrefix: string = '1'
): CompletionSuggestion[] {
    return fields.map(field => ({
        label: field.name,
        kind: getCompletionKind(field),
        detail: field.type + (field.calculated ? ' (formula)' : ''),
        documentation: field.label,
        insertText: field.name,
        sortText: `${sortPrefix}_${field.name}`,
    }));
}

// Build relationship name suggestions
function buildRelationshipSuggestions(fields: FieldDescribe[]): CompletionSuggestion[] {
    const suggestions: CompletionSuggestion[] = [];

    for (const { type, relationshipName, referenceTo } of fields) {
        const target = referenceTo?.[0];
        if (type !== 'reference' || !relationshipName || !target) continue;

        suggestions.push({
            label: relationshipName,
            kind: 'module',
            detail: `→ ${target}`,
            documentation: `Access fields from related ${target} record`,
            insertText: relationshipName,
            sortText: `2_${relationshipName}`,
        });
    }

    return suggestions;
}

// Build object name suggestions (for FROM clause)
async function buildObjectSuggestions(): Promise<CompletionSuggestion[]> {
    return (await getObjects())
        .filter(obj => obj.queryable)
        .map(obj => ({
            label: obj.name,
            kind: 'class',
            detail: obj.label,
            insertText: obj.name,
            sortText: obj.name,
        }));
}

// Build keyword suggestions
function buildKeywordSuggestions(clause: string): CompletionSuggestion[] {
    const suggestions: CompletionSuggestion[] = [];

    // Context-aware keyword filtering
    let keywords = SOQL_KEYWORDS;
    if (clause === 'ORDER BY') {
        keywords = SOQL_KEYWORDS.filter(k =>
            ['ASC', 'DESC', 'NULLS FIRST', 'NULLS LAST'].includes(k.name)
        );
    }

    for (const kw of keywords) {
        suggestions.push({
            label: kw.name,
            kind: 'keyword',
            detail: 'Keyword',
            documentation: kw.description,
            insertText: kw.name,
            sortText: `5_${kw.name}`,
        });
    }

    return suggestions;
}

// Build aggregate function suggestions
function buildAggregateSuggestions(): CompletionSuggestion[] {
    return AGGREGATE_FUNCTIONS.map(fn => ({
        label: fn.name,
        kind: 'function',
        detail: fn.signature,
        documentation: fn.description,
        insertText: `${fn.name}($0)`,
        snippet: true,
        sortText: `3_${fn.name}`,
    }));
}

// Build date literal suggestions
function buildDateLiteralSuggestions(): CompletionSuggestion[] {
    return DATE_LITERALS.map(dl => ({
        label: dl.name,
        kind: 'constant',
        detail: 'Date Literal',
        documentation: dl.description,
        insertText: dl.name,
        sortText: `4_${dl.name}`,
    }));
}

/**
 * SOQL suggestions for the cursor position.
 * Returns [] while autocomplete is deactivated.
 * @param text - full query text
 * @param offset - cursor offset into `text`
 */
export async function getSoqlCompletions(
    text: string,
    offset: number
): Promise<CompletionSuggestion[]> {
    if (!state.active) {
        return [];
    }

    // Extract FROM object, skipping names the org doesn't have (e.g. half-typed)
    const parsedFrom = extractFromObject(text);
    const resolvedFrom = parsedFrom ? await resolveObjectName(parsedFrom) : null;
    if (resolvedFrom) {
        state.fromObject = resolvedFrom;
    }
    const { fromObject } = state;

    // Detect context
    const clause = detectClause(text, offset);
    const dotChain = extractDotChain(text, offset);

    // Handle dot chain (relationship traversal)
    if (dotChain) {
        const target = fromObject && (await resolveRelationshipChain(fromObject, dotChain));
        const describe = target ? await describeObject(target) : null;
        if (!describe) return [];

        return [
            ...buildFieldSuggestions(describe.fields),
            ...buildRelationshipSuggestions(describe.fields),
        ];
    }

    let suggestions: CompletionSuggestion[] = [];
    const fromDescribe = fromObject ? await describeObject(fromObject) : null;
    const fields = fromDescribe?.fields ?? [];

    // Build context-specific suggestions
    switch (clause) {
        case 'FROM':
            suggestions = await buildObjectSuggestions();
            break;

        case 'SELECT':
            if (fields.length > 0) {
                suggestions = [
                    ...buildFieldSuggestions(fields),
                    ...buildRelationshipSuggestions(fields),
                    ...buildAggregateSuggestions(),
                ];
            } else {
                // No FROM object yet, show universal fields (Id) and aggregates
                suggestions = [
                    ...buildFieldSuggestions(UNIVERSAL_FIELDS, '0'),
                    ...buildAggregateSuggestions(),
                ];
            }
            break;

        case 'WHERE':
        case 'HAVING':
            if (fields.length > 0) {
                suggestions = [
                    ...buildFieldSuggestions(fields),
                    ...buildRelationshipSuggestions(fields),
                    ...buildDateLiteralSuggestions(),
                ];
            }
            break;

        case 'ORDER BY':
        case 'GROUP BY':
            if (fields.length > 0) {
                suggestions = [
                    ...buildFieldSuggestions(fields),
                    ...buildRelationshipSuggestions(fields),
                ];
            }
            break;
    }

    // Always include keywords in all contexts
    suggestions.push(...buildKeywordSuggestions(clause));

    return suggestions;
}

/** Completion source for SOQL editors */
export const soqlCompletionSource: CompletionSource = {
    triggerCharacters: ['.', ' '],
    provide: getSoqlCompletions,
};

// Activate autocomplete
export function activateSOQLAutocomplete(): void {
    state.active = true;
}

// Deactivate autocomplete (suggestions return empty until re-activated)
export function deactivateSOQLAutocomplete(): void {
    state.active = false;
}

// Clear state (on connection change)
export function clearState(): void {
    state.fromObject = null;
    state.failedAt = new Map();
}
