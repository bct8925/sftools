import type { BulkIngestOperation } from '../../types/salesforce';

export const OPERATION_LABELS: Record<BulkIngestOperation, string> = {
    insert: 'Insert',
    update: 'Update',
    upsert: 'Upsert',
    delete: 'Delete',
};

// Display order for the operation selector
export const OPERATIONS: BulkIngestOperation[] = ['insert', 'update', 'upsert', 'delete'];
