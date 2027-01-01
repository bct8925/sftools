import type { SObject } from '../types/salesforce';
import { getPlatform } from '../platform';

export interface FormatColumn {
    /** Field path (dot notation for relationships) */
    path: string;
    isSubquery?: boolean;
}

/**
 * Handles nested relationship fields like "Account.Owner.Name".
 * @returns The value at the path, or undefined if not found
 */
export function getValueByPath(record: SObject, path: string): unknown {
    if (!path) return undefined;
    const parts = path.split('.');
    let value: unknown = record;
    for (const part of parts) {
        if (value === null || value === undefined) return undefined;
        value = (value as Record<string, unknown>)[part];
    }
    return value;
}

export function formatCellValue(value: unknown, col?: FormatColumn): string {
    if (value === null || value === undefined) {
        return '';
    }

    if (col?.isSubquery && typeof value === 'object') {
        const subquery = value as { records?: unknown[]; totalSize?: number };
        if (subquery.records) {
            return `[${subquery.totalSize || subquery.records.length} records]`;
        }
        if (Array.isArray(value)) {
            return `[${value.length} records]`;
        }
    }

    if (typeof value === 'object') {
        const obj = value as Record<string, unknown>;
        if (obj.Name !== undefined) return String(obj.Name);
        if (obj.Id !== undefined) return String(obj.Id);
        return JSON.stringify(value);
    }

    return String(value);
}

export function escapeCsvField(value: string | null | undefined): string {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

/**
 * @returns Filename with timestamp (e.g., "Account_20240115T143022.csv")
 */
export function getExportFilename(objectName: string | null): string {
    const name = objectName || 'query';
    const timestamp = new Date().toISOString().slice(0, 19).replace(/[:-]/g, '');
    return `${name}_${timestamp}.csv`;
}

/**
 * Save CSV content: a browser download in Chrome, a save dialog in VS Code.
 */
export function downloadCsv(content: string, filename: string): void {
    getPlatform()
        .saveFile(filename, content, 'text/csv;charset=utf-8;')
        .catch(error => console.error('Failed to save CSV:', error));
}

export function recordsToCsv(
    records: SObject[],
    columns: Array<{ path: string; title: string; isSubquery?: boolean }>
): string {
    const header = columns.map(col => escapeCsvField(col.title)).join(',');

    const rows = records.map(record => {
        return columns
            .map(col => {
                const value = getValueByPath(record, col.path);
                const formatted = formatCellValue(value, col);
                return escapeCsvField(formatted);
            })
            .join(',');
    });

    return [header, ...rows].join('\n');
}
