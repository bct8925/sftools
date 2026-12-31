/**
 * Direct API calls for live tests: slow Apex, and finding and deleting what a test left in the org.
 * Every helper takes the org, so a test can also check the org that should NOT have changed.
 */

const API = '/services/data/v62.0';

export interface OrgAccess {
    accessToken: string;
    instanceUrl: string;
}

async function callApi<T>(
    org: OrgAccess,
    method: string,
    path: string,
    body?: unknown
): Promise<T> {
    const response = await fetch(`${org.instanceUrl}${API}${path}`, {
        method,
        headers: {
            Authorization: `Bearer ${org.accessToken}`,
            'Content-Type': 'application/json',
        },
        body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${text}`);
    return (text ? JSON.parse(text) : null) as T;
}

async function queryIds(org: OrgAccess, soql: string, api = ''): Promise<string[]> {
    const { records } = await callApi<{ records: { Id: string }[] }>(
        org,
        'GET',
        `${api}/query?q=${encodeURIComponent(soql)}`
    );
    return records.map(record => record.Id);
}

export function getAccountIds(org: OrgAccess, namePrefix: string): Promise<string[]> {
    return queryIds(org, `SELECT Id FROM Account WHERE Name LIKE '${namePrefix}%' LIMIT 2000`);
}

export async function deleteAccounts(org: OrgAccess, namePrefix: string): Promise<void> {
    const ids = await getAccountIds(org, namePrefix);
    for (let start = 0; start < ids.length; start += 200) {
        const batch = ids.slice(start, start + 200).join(',');
        await callApi(org, 'DELETE', `/composite/sobjects?ids=${batch}`);
    }
}

export async function getBulkJobState(org: OrgAccess, jobId: string): Promise<string> {
    return (await callApi<{ state: string }>(org, 'GET', `/jobs/ingest/${jobId}`)).state;
}

/** Run Apex without the extension, for example to produce a debug log */
export async function runApex(org: OrgAccess, code: string): Promise<void> {
    const result = await callApi<{ success: boolean }>(
        org,
        'GET',
        `/tooling/executeAnonymous?anonymousBody=${encodeURIComponent(code)}`
    );
    if (!result.success) throw new Error(`Apex failed: ${JSON.stringify(result)}`);
}

const DEBUG_OBJECTS = ['TraceFlag', 'DebugLevel', 'ApexLog'] as const;
export type DebugRecords = Record<(typeof DEBUG_OBJECTS)[number], string[]>;

/** The org's debug setup, so a test can later delete only what it added */
export async function getDebugRecords(org: OrgAccess): Promise<DebugRecords> {
    const ids = await Promise.all(
        DEBUG_OBJECTS.map(name => queryIds(org, `SELECT Id FROM ${name}`, '/tooling'))
    );
    return Object.fromEntries(DEBUG_OBJECTS.map((name, i) => [name, ids[i]])) as DebugRecords;
}

export async function deleteNewDebugRecords(org: OrgAccess, before: DebugRecords): Promise<void> {
    const after = await getDebugRecords(org);
    // In this order: a DebugLevel can't be deleted while a TraceFlag uses it
    for (const name of DEBUG_OBJECTS) {
        for (const id of after[name].filter(id => !before[name].includes(id))) {
            await callApi(org, 'DELETE', `/tooling/sobjects/${name}/${id}`);
        }
    }
}

async function createToolingRecord(
    org: OrgAccess,
    type: string,
    fields: Record<string, unknown>
): Promise<string> {
    return (await callApi<{ id: string }>(org, 'POST', `/tooling/sobjects/${type}`, fields)).id;
}

export async function deleteToolingRecord(org: OrgAccess, type: string, id: string): Promise<void> {
    await callApi(org, 'DELETE', `/tooling/sobjects/${type}/${id}`);
}

export function getFlowVersionIds(org: OrgAccess, flowName: string): Promise<string[]> {
    const soql = `SELECT Id FROM Flow WHERE Definition.DeveloperName = '${flowName}' ORDER BY VersionNumber`;
    return queryIds(org, soql, '/tooling');
}

/** Create a flow with two draft versions. Returns their IDs, version 1 first. */
export async function createDraftFlow(org: OrgAccess, flowName: string): Promise<string[]> {
    // One after the other: version 2 needs version 1
    for (const [version, fullName] of [
        [1, flowName],
        [2, `${flowName}-2`],
    ]) {
        await createToolingRecord(org, 'Flow', {
            FullName: fullName,
            Metadata: {
                label: flowName.replaceAll('_', ' '),
                processType: 'AutoLaunchedFlow',
                status: 'Draft',
                start: { locationX: 0, locationY: 0, connector: { targetReference: 'Set_Text' } },
                variables: [{ name: 'text', dataType: 'String', isCollection: false }],
                assignments: [
                    {
                        name: 'Set_Text',
                        label: 'Set Text',
                        locationX: 0,
                        locationY: 100,
                        assignmentItems: [
                            {
                                assignToReference: 'text',
                                operator: 'Assign',
                                value: { stringValue: String(version) },
                            },
                        ],
                    },
                ],
            },
        });
    }
    return getFlowVersionIds(org, flowName);
}

/**
 * Create a debug level and two trace flags for the current user. They start hours from now, so
 * they never overlap a flag in use.
 */
export async function createFutureTraceFlags(org: OrgAccess, levelName: string): Promise<string[]> {
    const userId = (await callApi<{ id: string }>(org, 'GET', '/chatter/users/me')).id;
    const levelId = await createToolingRecord(org, 'DebugLevel', {
        DeveloperName: levelName,
        MasterLabel: levelName,
    });
    const getTime = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
    return Promise.all(
        [5, 7].map(hours =>
            createToolingRecord(org, 'TraceFlag', {
                TracedEntityId: userId,
                DebugLevelId: levelId,
                LogType: 'USER_DEBUG',
                StartDate: getTime(hours),
                ExpirationDate: getTime(hours + 1),
            })
        )
    );
}

/**
 * Apex that inserts one Account after about 9.5 seconds per round. Apex may use 10 seconds of CPU,
 * but time spent waiting for a callout doesn't count, so it waits for busy Apex in its own org.
 */
export function buildSlowInsert(accountName: string, rounds: number): string {
    return `String busy = EncodingUtil.urlEncode('while (Limits.getCpuTime() < 9000) {}', 'UTF-8');
for (Integer i = 0; i < ${rounds}; i++) {
    HttpRequest request = new HttpRequest();
    request.setEndpoint(URL.getOrgDomainUrl().toExternalForm()
        + '${API}/tooling/executeAnonymous?anonymousBody=' + busy);
    request.setMethod('GET');
    request.setTimeout(60000);
    request.setHeader('Authorization', 'Bearer ' + UserInfo.getSessionId());
    System.assertEquals(200, new Http().send(request).getStatusCode());
}
insert new Account(Name = '${accountName}');`;
}
