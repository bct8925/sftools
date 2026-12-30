/**
 * REST API Handler
 *
 * Proxies HTTP requests to bypass CORS restrictions.
 * Supports all HTTP methods with headers and body.
 */

const { getPayload, deletePayload } = require('../payload-store');

// Errors that can only happen before any byte of the request is sent, with the step each
// must come from: a route can also be lost while reading from an open connection
const PRE_SEND_ERRORS = new Map([
    ['ENOTFOUND', 'getaddrinfo'],
    ['EAI_AGAIN', 'getaddrinfo'],
    ['ECONNREFUSED', 'connect'],
    ['EHOSTUNREACH', 'connect'],
    ['ENETUNREACH', 'connect'],
]);

/**
 * True when fetch failed without ever connecting. Anything unknown counts as maybe sent.
 * @param {object} [cause] - The `cause` of the error fetch threw
 * @returns {boolean}
 */
function isNeverConnected(cause) {
    if (!cause) {
        return false;
    }
    // One error per address tried: every attempt has to have failed before sending
    if (cause.errors) {
        return cause.errors.length > 0 && cause.errors.every(isNeverConnected);
    }
    if (cause.code === 'UND_ERR_CONNECT_TIMEOUT') {
        return true;
    }
    const step = PRE_SEND_ERRORS.get(cause.code);
    return step !== undefined && step === cause.syscall;
}

/**
 * Handle a REST API request
 * @param {object} request - The request object
 * @param {string} request.url - URL to fetch
 * @param {string} [request.method] - HTTP method (default: GET)
 * @param {object} [request.headers] - Request headers
 * @param {string|object} [request.body] - Request body (string or object)
 * @param {string} [request.largeBody] - Payload store ID for large request bodies
 * @returns {Promise<object>} - Response object. A failure has `notSent: true` when the request
 *   certainly never reached the server, so the extension may send it another way
 */
async function handleRest(request) {
    const { url, method = 'GET', headers = {}, largeBody } = request;
    let { body } = request;

    // Retrieve large body from payload store if referenced
    if (largeBody) {
        body = getPayload(largeBody);
        deletePayload(largeBody);
        if (body === null) {
            return {
                success: false,
                error: 'Large body payload not found or expired',
                notSent: true,
            };
        }
    }

    if (!url) {
        return {
            success: false,
            error: 'URL is required',
            notSent: true,
        };
    }

    try {
        // Prepare fetch options
        const fetchOptions = {
            method,
            headers: { ...headers },
        };

        // Handle body - can be string or object
        if (body !== undefined && body !== null) {
            if (typeof body === 'object') {
                fetchOptions.body = JSON.stringify(body);
            } else {
                fetchOptions.body = body;
            }
        }

        // Make the request
        const response = await fetch(url, fetchOptions);

        // Extract response headers
        const responseHeaders = {};
        response.headers.forEach((value, key) => {
            responseHeaders[key.toLowerCase()] = value;
        });

        // Get response body as text
        const data = await response.text();

        return {
            success: response.ok,
            status: response.status,
            statusText: response.statusText,
            headers: responseHeaders,
            data,
        };
    } catch (error) {
        return {
            success: false,
            error: error.message,
            ...(isNeverConnected(error.cause) && { notSent: true }),
        };
    }
}

module.exports = { handleRest };
