import type { FieldDescribe, BulkIngestOperation, ColumnMapping } from '../types/salesforce';

export function getEligibleFields(
    fields: FieldDescribe[],
    operation: BulkIngestOperation,
    externalIdFieldName?: string
): FieldDescribe[] {
    switch (operation) {
        case 'insert':
            return fields.filter(f => f.createable);

        case 'update':
            return fields.filter(f => f.updateable || f.name === 'Id');

        case 'upsert':
            // Always include the externalIdField even if not createable/updateable
            return fields.filter(
                f =>
                    f.createable ||
                    f.updateable ||
                    (externalIdFieldName && f.name === externalIdFieldName)
            );

        case 'delete':
            return fields.filter(f => f.name === 'Id');
    }
}

export function autoMapColumns(
    csvHeaders: string[],
    eligibleFields: FieldDescribe[]
): ColumnMapping[] {
    const byApiName = new Map(eligibleFields.map(f => [f.name.toLowerCase(), f]));
    const byLabel = new Map(eligibleFields.map(f => [f.label.toLowerCase(), f]));

    return csvHeaders.map((header, csvIndex) => {
        const key = header.toLowerCase();

        const byName = byApiName.get(key);
        if (byName) {
            return {
                csvHeader: header,
                csvIndex,
                fieldApiName: byName.name,
                included: true,
                mappingSource: 'api-name',
            };
        }

        const byLbl = byLabel.get(key);
        if (byLbl) {
            return {
                csvHeader: header,
                csvIndex,
                fieldApiName: byLbl.name,
                included: true,
                mappingSource: 'label',
            };
        }

        return {
            csvHeader: header,
            csvIndex,
            fieldApiName: null,
            included: false,
            mappingSource: 'none',
        };
    });
}

/**
 * Create mappings for new CSV headers, preserving previous mappings where
 * the header name matches (case-insensitive) and the assigned field is
 * still eligible. Unmatched headers fall back to auto-map logic.
 */
export function remapColumns(
    newHeaders: string[],
    eligibleFields: FieldDescribe[],
    previousMappings: ColumnMapping[]
): ColumnMapping[] {
    const previousByHeader = new Map(previousMappings.map(m => [m.csvHeader.toLowerCase(), m]));

    const eligibleNames = new Set(eligibleFields.map(f => f.name));

    const byApiName = new Map(eligibleFields.map(f => [f.name.toLowerCase(), f]));
    const byLabel = new Map(eligibleFields.map(f => [f.label.toLowerCase(), f]));

    return newHeaders.map((header, csvIndex) => {
        const key = header.toLowerCase();
        const prev = previousByHeader.get(key);

        if (prev?.fieldApiName && eligibleNames.has(prev.fieldApiName)) {
            return {
                csvHeader: header,
                csvIndex,
                fieldApiName: prev.fieldApiName,
                included: prev.included,
                mappingSource: prev.mappingSource,
            };
        }

        const byName = byApiName.get(key);
        if (byName) {
            return {
                csvHeader: header,
                csvIndex,
                fieldApiName: byName.name,
                included: true,
                mappingSource: 'api-name',
            };
        }

        const byLbl = byLabel.get(key);
        if (byLbl) {
            return {
                csvHeader: header,
                csvIndex,
                fieldApiName: byLbl.name,
                included: true,
                mappingSource: 'label',
            };
        }

        return {
            csvHeader: header,
            csvIndex,
            fieldApiName: null,
            included: false,
            mappingSource: 'none',
        };
    });
}

export interface MappingValidationResult {
    valid: boolean;
    errors: string[];
}

export function validateMappings(
    mappings: ColumnMapping[],
    operation: BulkIngestOperation,
    externalIdFieldName?: string
): MappingValidationResult {
    const errors: string[] = [];

    const included = mappings.filter(m => m.included && m.fieldApiName !== null);
    const assignedNames = included.map(m => m.fieldApiName!);

    if (operation === 'update' || operation === 'delete') {
        if (!assignedNames.includes('Id')) {
            errors.push('The Id field must be mapped for ' + operation + ' operations.');
        }
    }

    if (operation === 'upsert') {
        if (!externalIdFieldName) {
            errors.push('An external ID field must be selected for upsert operations.');
        } else if (!assignedNames.includes(externalIdFieldName)) {
            errors.push(`The external ID field "${externalIdFieldName}" must be mapped.`);
        }
    }

    const seen = new Set<string>();
    for (const name of assignedNames) {
        if (seen.has(name)) {
            errors.push(`Field "${name}" is mapped to more than one CSV column.`);
        }
        seen.add(name);
    }

    if (operation !== 'delete' && included.length === 0) {
        errors.push('At least one column must be mapped.');
    }

    return { valid: errors.length === 0, errors };
}
