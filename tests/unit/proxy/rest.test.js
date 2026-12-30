/**
 * Tests for sftools-proxy/src/handlers/rest.js: whether a failed request is marked notSent.
 * The extension sends a notSent request directly, so a wrong mark sends a write twice.
 */

import net from 'node:net';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { handleRest } from '../../../sftools-proxy/src/handlers/rest.js';

/** A local TCP server, so the errors are the ones Node's fetch really raises */
function listen(onConnection) {
    return new Promise(resolve => {
        const server = net.createServer(onConnection);
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

function send(url) {
    return handleRest({ url, method: 'POST', body: '{}' });
}

/** The shape of a fetch failure: a TypeError whose cause says what went wrong */
function fetchFailure(cause) {
    return new TypeError('fetch failed', { cause });
}

describe('handleRest failures', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each(['127.0.0.1', 'localhost'])('marks a refused connection to %s notSent', async host => {
        // Setup
        const server = await listen(() => {});
        const { port } = server.address();
        await new Promise(resolve => server.close(resolve));

        // Test
        const response = await send(`http://${host}:${port}/`);

        // Asserts
        expect(response).toEqual({ success: false, error: 'fetch failed', notSent: true });
    });

    it.each([
        ['resets', socket => socket.resetAndDestroy()],
        ['closes', socket => socket.end()],
    ])('does not mark notSent when the server %s after the request', async (_case, end) => {
        // Setup
        const server = await listen(socket => socket.once('data', () => end(socket)));

        // Test
        const response = await send(`http://127.0.0.1:${server.address().port}/`);
        server.close();

        // Asserts
        expect(response).toEqual({ success: false, error: 'fetch failed' });
    });

    it.each([
        ['an unknown host', { code: 'ENOTFOUND', syscall: 'getaddrinfo' }],
        ['a DNS lookup that could not finish', { code: 'EAI_AGAIN', syscall: 'getaddrinfo' }],
        ['no route to the host', { code: 'EHOSTUNREACH', syscall: 'connect' }],
        ['no route to the network', { code: 'ENETUNREACH', syscall: 'connect' }],
        ['a connect timeout', { code: 'UND_ERR_CONNECT_TIMEOUT' }],
    ])('marks %s notSent', async (_case, cause) => {
        // Setup
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(fetchFailure(cause)));

        // Test
        const response = await send('https://example.my.salesforce.com');

        // Asserts
        expect(response.notSent).toBe(true);
    });

    it.each([
        ['a route lost on an open connection', { code: 'EHOSTUNREACH', syscall: 'read' }],
        ['a timed out socket', { code: 'ETIMEDOUT', syscall: 'connect' }],
        ['a header timeout', { code: 'UND_ERR_HEADERS_TIMEOUT' }],
        ['a body timeout', { code: 'UND_ERR_BODY_TIMEOUT' }],
        ['an unknown code', { code: 'SOMETHING_NEW' }],
        ['no code', {}],
        ['no cause', undefined],
        [
            'several attempts of which one may have connected',
            {
                code: 'ECONNREFUSED',
                errors: [
                    { code: 'ECONNREFUSED', syscall: 'connect' },
                    { code: 'ECONNRESET', syscall: 'read' },
                ],
            },
        ],
    ])('does not mark notSent for %s', async (_case, cause) => {
        // Setup
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(fetchFailure(cause)));

        // Test
        const response = await send('https://example.my.salesforce.com');

        // Asserts
        expect(response).not.toHaveProperty('notSent');
    });

    it.each([
        ['there is no URL', {}],
        ['the large body is gone', { url: 'https://example.com', largeBody: 'expired' }],
    ])('marks notSent when %s', async (_case, request) => {
        // Test
        const response = await handleRest(request);

        // Asserts
        expect(response).toMatchObject({ success: false, notSent: true });
    });
});
