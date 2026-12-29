// Fake Salesforce REST API for the extension-host tests. Started by run-tests.mjs;
// the fake sf CLI points every org at it. Records every request so tests can read
// them back from GET /__requests.

import { createServer } from 'http';

const ACCOUNTS = [
    {
        attributes: {
            type: 'Account',
            url: '/services/data/v62.0/sobjects/Account/001FAKE000000001',
        },
        Id: '001FAKE000000001',
        Name: 'Acme Corporation',
    },
    {
        attributes: {
            type: 'Account',
            url: '/services/data/v62.0/sobjects/Account/001FAKE000000002',
        },
        Id: '001FAKE000000002',
        Name: 'Globex',
    },
];

function respond(url) {
    const path = url.pathname;
    if (/\/services\/data\/?$/.test(path)) {
        return [{ version: '62.0', url: '/services/data/v62.0', label: "Winter '25" }];
    }
    if (/\/query\/?$/.test(path)) {
        if (url.searchParams.get('columns') === 'true') {
            return {
                columnMetadata: [
                    { columnName: 'Id', displayName: 'Id', aggregate: false, joinColumns: [] },
                    { columnName: 'Name', displayName: 'Name', aggregate: false, joinColumns: [] },
                ],
                entityName: 'Account',
                groupBy: false,
                idSelected: true,
                keyPrefix: '001',
            };
        }
        return { totalSize: ACCOUNTS.length, done: true, records: ACCOUNTS };
    }
    if (/\/sobjects\/?$/.test(path)) {
        return {
            encoding: 'UTF-8',
            maxBatchSize: 200,
            sobjects: [{ name: 'Account', label: 'Account', keyPrefix: '001', queryable: true }],
        };
    }
    return { totalSize: 0, done: true, records: [] };
}

export function startFakeSalesforce() {
    const requests = [];
    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname === '/__requests') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(requests));
            return;
        }
        requests.push({
            method: req.method,
            path: url.pathname,
            search: url.search,
            authorization: req.headers.authorization ?? null,
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(respond(url)));
    });
    return new Promise(resolve => {
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
        });
    });
}
