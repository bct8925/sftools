import type { FieldDescribe } from '../types/salesforce';

/**
 * Handles null/undefined and type coercion for form field comparison.
 */
export function valuesEqual(original: unknown, newValue: unknown): boolean {
    if (original === null || original === undefined) {
        return newValue === null || newValue === undefined || newValue === '';
    }
    return String(original) === String(newValue ?? '');
}

export function isNullish(value: unknown): value is null | undefined {
    return value === null || value === undefined;
}

export function isEmpty(value: unknown): boolean {
    return value === null || value === undefined || value === '';
}

export function ensureString(value: unknown, defaultValue = ''): string {
    if (value === null || value === undefined) return defaultValue;
    return String(value);
}

export function parseFieldValue(
    stringValue: string | null,
    field: FieldDescribe
): string | number | boolean | null {
    if (stringValue === '' || stringValue === null) return null;

    switch (field.type) {
        case 'boolean':
            return stringValue.toLowerCase() === 'true';
        case 'int': {
            const intVal = parseInt(stringValue, 10);
            return isNaN(intVal) ? null : intVal;
        }
        case 'double':
        case 'currency':
        case 'percent': {
            const floatVal = parseFloat(stringValue);
            return isNaN(floatVal) ? null : floatVal;
        }
        default:
            return stringValue;
    }
}

export function formatFieldForInput(value: unknown, field: FieldDescribe): string {
    if (value === null || value === undefined) return '';

    switch (field.type) {
        case 'boolean':
            return value ? 'true' : 'false';
        case 'datetime':
        case 'date':
        case 'double':
        case 'currency':
        case 'percent':
        case 'int':
        default:
            return String(value);
    }
}
