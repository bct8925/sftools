// Salesforce API Response Mocks for testing
// Re-exported from shared mocks for backwards compatibility

export {
    createMockResponse,
    createErrorResponse,
    createSalesforceMocks,
    createMockConnection,
} from '../../shared/mocks/mock-data.js';

/** Answer each composite request as if Salesforce deleted every row */
export function answerDeleted(_endpoint: string, options: { body?: string }) {
    const { compositeRequest } = JSON.parse(options.body!) as {
        compositeRequest: { referenceId: string }[];
    };
    return Promise.resolve({
        json: {
            compositeResponse: compositeRequest.map(({ referenceId }) => ({
                referenceId,
                httpStatusCode: 204,
                body: null,
            })),
        },
    });
}
