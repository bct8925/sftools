# Testing - sftools

> **Parent context**: This extends [../CLAUDE.md](../CLAUDE.md)
> **Test coverage matrix**: See [TEST_SCENARIOS.md](TEST_SCENARIOS.md) for all test IDs and scenarios

## Overview

| Aspect | Details |
|--------|---------|
| **Unit Tests** | Vitest with jsdom, Chrome API mocks, TypeScript |
| **Integration Tests** | Vitest with real Salesforce API calls (a live org) |
| **Frontend Tests** | Vitest with Playwright, headless browser, mocked APIs |
| **Extension Tests** | Vitest with Playwright, the built extension loaded into Chromium (real service worker and `chrome.*`), Salesforce mocked at the network layer |
| **VS Code Tests** | Mocha in a real VS Code extension host (`@vscode/test-electron`), fake `sf` CLI and fake Salesforce server |
| **Live modes** | `test:extension:live` and `test:vscode:live`: the same two harnesses against real orgs (see [Live Salesforce Orgs](#live-salesforce-orgs)) |

All suites except the VS Code extension-host tests (mocha inside VS Code) use Vitest and are visible in VSCode's Testing panel.

## Quick Commands

```bash
# Unit tests
npm run test:unit                        # Run all unit tests
npm run test:unit -- auth.test.ts        # Run specific file
npm run test:unit:watch                  # Watch mode
npm run test:unit:coverage               # With coverage report

# Integration tests (live org; .env.test from test:refresh-token)
npm run test:refresh-token -- sftools-test   # Write .env.test from an sf CLI org alias
npm run test:integration                 # Run all
npm run test:integration -- query        # Match pattern

# Frontend tests (Vitest + Playwright)
npm run test:frontend                    # Run all (headless)
npm run test:frontend -- -t "Query"      # Filter by test name
npm run test:frontend:watch              # Watch mode

# Extension tests (real unpacked extension in headless Chromium)
npm run test:extension                   # Build, then run all
npm run test:extension:only              # Run against the existing dist/ build
SFTOOLS_HEADED=1 npm run test:extension:only   # Watch it in a visible window
npm run test:extension:live              # Build, then run tests/extension/live/ against real orgs

# VS Code extension-host tests (real VS Code)
npm run test:vscode                      # Build the VS Code extension, then run all
npm --prefix vscode run test:run         # Run against the existing build
VSCODE_TEST_GREP="side bar" npm run test:vscode   # Filter by test title
npm run test:vscode:live                 # Real sf CLI and real orgs (suite/live.test.ts)
npm run test:vscode:ui:live              # Playwright clicks through a real VS Code window, real orgs
```

## Directory Structure

```
tests/
├── unit/                     # Vitest unit tests (jsdom)
│   ├── setup.ts              # Global setup, Chrome mock install
│   ├── mocks/
│   │   ├── chrome.ts         # Chrome extension API mock
│   │   └── salesforce.ts     # API response factories
│   ├── api/                  # Tests for src/api/*
│   │   ├── cors-detection.test.ts
│   │   ├── debug-logs.test.ts
│   │   ├── fetch.test.ts
│   │   ├── salesforce-request.test.ts
│   │   └── salesforce.test.ts
│   ├── auth/                 # Tests for src/auth/*
│   │   ├── auth.test.ts
│   │   └── oauth-credentials.test.ts
│   ├── hooks/                # Tests for src/hooks/*
│   ├── lib/                  # Tests for src/lib/*
│   │   └── ...
│   └── proxy/                # Tests for sftools-proxy/src/*
│
├── integration/              # Vitest integration tests (node, live org)
│   ├── global-setup.ts       # Preflight: token check/refresh through sf, storage warning
│   ├── setup.ts              # Salesforce client, TestDataManager, run-tag sweep
│   ├── token-help.ts         # "what to run" message for missing/expired tokens
│   ├── apex.test.ts
│   ├── query.test.ts
│   └── ...
│
├── browser/                  # Vitest browser tests (Playwright)
│   ├── global-setup.ts       # Vite + browser servers, once per run
│   ├── setup.ts              # Browser context and page lifecycle
│   ├── test-utils.ts         # Page object factories, navigation
│   ├── types.ts              # Test configuration types
│   ├── specs/                # Test files by feature
│   │   ├── query/
│   │   ├── apex/
│   │   ├── record/
│   │   └── ...
│   ├── pages/                # Page object models
│   │   ├── base.page.ts
│   │   ├── query-tab.page.ts
│   │   └── ...
│   ├── helpers/
│   │   ├── monaco-helpers.ts
│   │   └── vite-server.ts    # Starts Vite, reports the URL it really got
│   └── services/
│       ├── extension-loader.ts   # loadExtension() for the extension suite
│       ├── headless-loader.ts
│       └── salesforce-client.ts
│
├── extension/                # Real extension in Chromium (npm run test:extension)
│   ├── global-setup.ts       # Fails fast when dist/ isn't built
│   ├── setup.ts              # Loads the extension per file, fresh page per test
│   ├── test-utils.ts         # openApp, openRecord, setupMocks, page objects
│   ├── live-org.ts           # Live mode: orgs from sf, manifest copy with host access
│   ├── specs/                # app-shell, query, record, rest-api, settings (mocked)
│   └── live/                 # SFTOOLS_LIVE=1 only: org switches, proxy, sign-in and more
│
└── shared/                   # Shared mock infrastructure
    └── mocks/
        ├── index.ts
        ├── mock-data.ts
        ├── mock-scenarios.ts
        ├── playwright-adapter.ts  # MockRouter
        └── chrome-browser-mock.ts
```

## Test ID Convention

Each test has a hierarchical ID for traceability:

| Prefix | Area |
|--------|------|
| `Q-F-xxx` | Query Tab (Frontend) |
| `A-F-xxx` | Apex Tab (Frontend) |
| `R-F-xxx` | REST API Tab (Frontend) |
| `E-F-xxx` | Events Tab (Frontend) |
| `S-F-xxx` | Settings (Frontend) |
| `RV-F-xxx` | Record Viewer (Frontend) |
| `SB-F-xxx` | Schema Browser (Frontend) |
| `U-F-xxx` | Utils Tab (Frontend) |
| `*-I-xxx` | Integration Tests |
| `*-U-xxx` | Unit Tests |

## Unit Tests

### Configuration

Tests use Vitest with jsdom environment:

```typescript
// vitest.config.ts
export default defineConfig({
  test: {
    environment: 'jsdom',
    setupFiles: ['tests/unit/setup.ts'],
    include: ['tests/unit/**/*.test.ts'],
    globals: true
  }
});
```

### Chrome Mock

The Chrome API mock provides storage, runtime messaging, and more:

```typescript
import { chromeMock } from '../mocks/chrome';

beforeEach(() => {
  chromeMock._reset(); // Clear state
});

it('reads connection', () => {
  chromeMock._setStorageData({
    connections: [{ id: '1', accessToken: 'token' }]
  });

  expect(getAccessToken()).toBe('token');
});
```

### Chrome Mock API

| Method | Purpose |
|--------|---------|
| `chromeMock._reset()` | Clear all storage and state |
| `chromeMock._setStorageData(data)` | Set storage.local data |
| `chromeMock._getStorageData()` | Get current storage data |
| `chromeMock._triggerStorageChange(changes)` | Trigger storage change event |

## Integration Tests

### Setup

Requires `.env.test` in the project root (gitignored; never commit it). Write it from an org that is
logged in to the sf CLI (see [Live Salesforce Orgs](#live-salesforce-orgs)):

```bash
npm run test:refresh-token -- sftools-test     # alias argument, or SF_TEST_ORG=..., default sftools-test
```

```
SF_ACCESS_TOKEN=...          # never printed by the script
SF_INSTANCE_URL=https://your-org.my.salesforce.com
SF_TEST_ORG=sftools-test     # lets the suite refresh an expired token through sf
```

The script reads the token with `sf org auth show-access-token`: current sf CLIs redact `accessToken` in
`sf org display --json`, which made older `.env.test` files hold `[REDACTED] ...` (every request then failed
with `INVALID_AUTH_HEADER`). Shared helper: `scripts/lib/sf-org-auth.js`.

**Token expiry:** `global-setup.ts` checks the token once before the run. If it's rejected and
`SF_TEST_ORG` is set, it gets a fresh one through `sf` and rewrites `.env.test`; during the run,
`salesforce.fetch()` refreshes once more on a 401. Without `SF_TEST_ORG` the run stops with a message
naming the command to run (`npm run test:refresh-token -- <alias>`).

**Platform Event tests (E-I-013..016)** need `SFToolsTestEvent__e` (fields `Message__c`, `TestId__c`),
defined in `test-metadata/` (with `sfdx-project.json` at the repo root). Deploy once per org:

```bash
sf project deploy start -d test-metadata -o sftools-test
```

Without it those tests are reported as skipped, with that command as the reason.

**Cleanup:** tests track what they create (`TestDataManager`, the debug-log helpers) and delete it in
`afterEach`. As a safety net, `uniqueName()` embeds a per-file run tag, and `setup.ts` deletes every
Account/Contact carrying it in `afterAll`, so records from a test that failed before tracking them
(for example, Accounts inserted by anonymous Apex) don't stay behind.

### What the integration suite changes in the org

| Object | What | Cleanup |
|--------|------|---------|
| Account | Created by query, record-viewer, REST, Apex tests (`<Prefix>_sft<runtag>_<n>`) | Deleted in `afterEach`, run-tag sweep in `afterAll` (they stay in the Recycle Bin) |
| TraceFlag | Created for the current user (debug-log tests) | Deleted in `afterEach`. **DL-I-006 deletes every TraceFlag in the org**, including ones it didn't create |
| DebugLevel | `SFTOOLS_DEBUG_TEST`, created if missing | Deleted when the run created it |
| ApexLog | Generated by anonymous Apex | DL-I-008 deletes one; the rest are left (they don't use data storage) |
| Bulk API query jobs | Created by bulk-query tests | Deleted in `afterEach` |
| SFToolsTestEvent__e | Platform Events published | Not stored |

Record-creating tests need free **data storage**. A Developer Edition org has 5 MB (about 2,500
records); when it's full, every create fails with `storage limit exceeded` and the preflight prints a
warning. Check with `sf org list limits -o <alias>` (`DataStorageMB`).

### TestDataManager

Automatic cleanup of created records:

```typescript
import { TestDataManager } from './setup';

describe('Q-I-001: Query returns results', () => {
  const testData = new TestDataManager();

  afterEach(async () => {
    await testData.cleanup();
  });

  it('executes query', async () => {
    const accountId = await testData.create('Account', {
      Name: uniqueName('TestAccount')
    });

    const result = await salesforce.query(
      `SELECT Id, Name FROM Account WHERE Id = '${accountId}'`
    );

    expect(result.records).toHaveLength(1);
  });
});
```

## Frontend Tests

### Architecture

Frontend tests use **Vitest with Playwright** for browser automation:

```
vitest.config.browser.ts
    ├── global-setup.ts (once per run)
    │   ├── Starts Vite dev server (port 5174, or the next free one)
    │   └── Launches headless Chromium via Playwright
    └── setup.ts (beforeAll/afterAll)
        ├── Connects to the shared browser
        ├── Injects Chrome API mocks
        └── Creates fresh page per test (beforeEach)
```

Runs on one machine can overlap (CI has several runners on one Mac). Each run starts its own Vite server, and `VITE_BASE_URL` holds the URL that server really got. Always load pages from `baseUrl` in the test context; never hard-code a port.

### Configuration

```typescript
// vitest.config.browser.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/browser/**/*.test.ts'],
    globalSetup: ['tests/browser/global-setup.ts'],
    setupFiles: ['tests/browser/setup.ts'],
    testTimeout: 60000,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } }
  }
});
```

### Writing Frontend Tests

```typescript
// tests/browser/specs/feature/my-feature.test.ts
import { describe, it, beforeEach, expect } from 'vitest';
import {
    getTestContext,
    createPageObjects,
    setupMocks,
    navigateToExtension,
    MockRouter,
} from '../../test-utils';

describe('My Feature', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onQuery(/\/query/, [
            { Id: '001xxx', Name: 'Test Account' }
        ]);
        await setupMocks(router);
    });

    it('executes query successfully', async () => {
        const { page } = getTestContext();
        const { queryTab } = createPageObjects(page);

        await navigateToExtension();
        await queryTab.navigateTo();
        await queryTab.executeQuery('SELECT Id, Name FROM Account');

        const status = await queryTab.getStatus();
        expect(status.type).toBe('success');

        const count = await queryTab.getResultsCount();
        expect(count).toBe(1);
    });
});
```

### Test Utilities

```typescript
import {
    getTestContext,      // Get current page/context
    createPageObjects,   // Create page objects for current page
    setupMocks,          // Apply MockRouter to browser context
    navigateToExtension, // Navigate to main app (home screen)
    navigateToRecord,    // Navigate to record viewer
    MockRouter,          // Mock Salesforce API responses
} from '../../test-utils';
```

### MockRouter API

```typescript
const router = new MockRouter();

// Mock SOQL queries
router.onQuery(/\/query/, records, columnMetadata);

// Mock object describe
router.onDescribe('Account', fields);

// Mock Apex execution
router.onApexExecute(true, true, 'Debug log content');

// Mock record operations
router.onGetRecord('Account', '001xxx', record);
router.onUpdateRecord('Account', '001xxx');

// Apply to browser context
await setupMocks(router);
```

### Page Objects

Each tab/page has a page object with semantic methods:

```typescript
const { page } = getTestContext();
const { queryTab, apexTab, recordPage, schemaPage } = createPageObjects(page);

// Tab navigation (from home screen)
await queryTab.navigateTo();  // Clicks home tile if on home, or navigates directly
await queryTab.executeQuery('SELECT Id FROM Account');
await queryTab.getStatus();
await queryTab.getResultsCount();

// Apex tab
await apexTab.navigateTo();
await apexTab.executeCode('System.debug("Hello");');
await apexTab.getLogContent();

// Schema tab
await schemaPage.navigateTo();

// Record page
await navigateToRecord('Account', '001xxx');
await recordPage.getFieldValue('Name');
await recordPage.editField('Name', 'New Value');
```

### Navigation Pattern

Tests navigate using the home screen tile grid:

```typescript
// Each page object's navigateTo() checks if on home screen
// If on home screen: clicks the feature tile (e.g., data-testid="tile-query")
// If already in a feature: may click waffle button first to return home
await queryTab.navigateTo();
```

### Running Specific Tests

```bash
# Filter by test name pattern
npm run test:frontend -- -t "Query"
npm run test:frontend -- -t "Q-F-001"

# Watch mode
npm run test:frontend:watch
```

## Extension Tests (real Chrome extension)

`npm run test:extension` builds the extension, then loads the unpacked build (project root, whose
`manifest.json` points into `dist/`) into Playwright's Chromium with
`tests/browser/services/extension-loader.ts`. Tests open the real `chrome-extension://<id>/dist/pages/...`
pages, with the real background service worker and real `chrome.storage` / `chrome.runtime`. Nothing
in Chrome is mocked; Salesforce is faked at the network layer with `MockRouter` on the browser context,
which also intercepts requests made by the service worker.

```
vitest.config.extension.ts
    ├── global-setup.ts      # Checks dist/ exists
    └── setup.ts
        ├── beforeAll: loadExtension() (one Chromium per test file), seed a Bearer
        │              connection into chrome.storage.local via the service worker
        ├── beforeEach: catch-all salesforce.com route (nothing leaves the browser), new page
        └── afterEach: close page, unrouteAll
```

**Headless:** the loader uses Chromium's *new* headless mode (`channel: 'chromium'`, `headless: true`),
which is the full browser without a window and loads extensions. Plain `headless: true` would use
`chromium-headless-shell`, which can't load extensions. No X server is needed, so the suite runs as is
in containers and CI. Set `SFTOOLS_HEADED=1` to watch it in a window (needs a display).

**Needs:** `npm run build` output in `dist/`, and Playwright's Chromium (`npx playwright install chromium`;
the full `chromium` build, not only the headless shell).

```typescript
// tests/extension/specs/my-feature.test.ts
import { describe, it, beforeEach, expect } from 'vitest';
import { getExtensionContext, createPageObjects, setupMocks, openApp, MockRouter } from '../test-utils';

describe('X-E-xxx: My feature in the real extension', () => {
    beforeEach(async () => {
        const router = new MockRouter();
        router.onQuery(/\/query/, [{ Id: '001xxx', Name: 'Test Account' }]);
        await setupMocks(router);
    });

    it('works', async () => {
        const { page, serviceWorker } = getExtensionContext();
        const { queryTab } = createPageObjects(page); // page objects from tests/browser/pages
        await openApp();
        await queryTab.navigateTo();
        // serviceWorker.evaluate(() => chrome.storage.local.get(...)) reads real extension state
    });
});
```

Don't import `tests/browser/test-utils` here: it registers the frontend suite's hooks.

## VS Code Tests (real VS Code)

`npm run test:vscode` builds the VS Code extension (`vscode/`), bundles the tests, downloads VS Code
and runs mocha inside its extension host:

```
vscode/test/
├── run-tests.mjs            # Entry: xvfb-run wrapper, fixtures, @vscode/test-electron runTests()
├── build-tests.mjs          # esbuild: suite/*.ts -> vscode/out/test/suite/*.js
├── suite/
│   ├── index.ts             # Mocha runner loaded by VS Code
│   └── extension.test.ts    # VS-E-xxx smoke tests
└── fixtures/
    ├── fake-sf.mjs          # Fake sf CLI (canned --json), logs calls to $FAKE_SF_LOG
    └── fake-salesforce.mjs  # Local HTTP server the fake orgs point at; GET /__requests
```

`run-tests.mjs` creates a temporary workspace whose `.vscode/settings.json` sets `sftools.sfPath` to
`fake-sf.mjs`, so no real org or `sf` login is needed. The fake CLI reports two orgs (`dev`, the default,
and `qa`) whose instance URL is the local fake Salesforce server, and returns `fake-token-<alias>`
tokens. Tests read `$FAKE_SF_LOG` and `GET <instance>/__requests` to check what the extension did.
VS Code runs with `--disable-extensions` and a throwaway user-data dir, with updates, telemetry and AI
features turned off.

**Why `@vscode/test-electron`:** the run needs custom setup before VS Code starts (fake server, generated
workspace settings, env for the fake CLI, xvfb wrapping), which is a few lines around `runTests()`.
`@vscode/test-cli` is a config-file wrapper over the same package and would add a layer without removing
any of that setup.

**Needs:**
- `npm --prefix vscode install` and `npm --prefix sftools-proxy install` (the host bundle includes the
  proxy's streaming code and its packages).
- Network access to `update.code.visualstudio.com` (and its download CDN) on the first run. VS Code is
  cached in `vscode/.vscode-test/` (gitignored); pin a version with `VSCODE_TEST_VERSION=1.95.0`.
- On Linux without `$DISPLAY`: `xvfb-run` (package `xvfb`). The script re-runs itself under
  `xvfb-run -a` automatically. Electron's usual libraries (GTK 3, NSS, libasound, libgbm) must be
  installed.
- VS Code is started with `--disable-dev-shm-usage --no-sandbox --disable-gpu`; containers often have a
  64 MB `/dev/shm`, which otherwise crashes the renderer.

VS Code's own log output (dbus errors, "Failed to fetch" from the marketplace query) is noise; the mocha
`✔`/`passing` lines are the result.

## Live Salesforce Orgs

The integration suite and the live modes of the extension and VS Code suites run against real orgs
that are logged in to the Salesforce CLI. Use throwaway Developer Edition orgs only.

### Logging in

```bash
# The sfdx auth URL (force://...) is a credential: keep it in a file outside the repo, never in a log
umask 077; printf '%s' "$SF_AUTH_URL" > /tmp/org1.url
sf org login sfdx-url --sfdx-url-file /tmp/org1.url --alias sftools-test
printf '%s' "$SF_AUTH_URL_BRI64" > /tmp/org2.url
sf org login sfdx-url --sfdx-url-file /tmp/org2.url --alias sftools-test-2
rm /tmp/org1.url /tmp/org2.url
```

| Alias | Used by | Override |
|-------|---------|----------|
| `sftools-test` | Integration suite, both live modes (primary org) | `npm run test:refresh-token -- <alias>`, `SFTOOLS_LIVE_ORG` |
| `sftools-test-2` | Org-switching tests in both live modes | `SFTOOLS_LIVE_ORG_2` (`""` skips the extension switch test) |

Get an auth URL from an existing login with `sf org auth show-sfdx-auth-url --target-org <alias> --json`
(`.result.sfdxAuthUrl`); current sf CLIs redact it in `sf org display --verbose`. Tokens never go into the
repo: `.env.test` is gitignored, and the live modes read tokens from `sf` at run time.

### Extension live mode (`npm run test:extension:live`)

`SFTOOLS_LIVE=1` switches `vitest.config.extension.ts` to `tests/extension/live/` (the default run only
includes `specs/`, so `npm run test:extension` stays offline). `setup.ts` then:

- reads both orgs' access token and instance URL from `sf` (`live-org.ts`);
- loads the extension from a temporary copy whose `manifest.json` moves `optional_host_permissions` into
  `host_permissions` (`dist/` is a symlink to the real build). The extension calls Salesforce from its
  service worker, which skips CORS only once the user grants that optional host access; Chrome asks in a
  bubble Playwright can't click, so the copy starts in the "user clicked Allow" state. The manifest
  `key` is unchanged, so the extension ID is too;
- stores real Bearer connections (primary first, so it's active) in `chrome.storage.local`, and adds
  no routes, so requests reach Salesforce;
- logs hosts whose requests failed at the network level (`[live] Requests that failed ...`), which is how
  a firewall block shows up.

| Test | Checks | Changes in the org |
|------|--------|--------------------|
| X-L-001 | App loads, header shows the org (My Domain name) | none |
| X-L-002 | SOQL on User returns the same rows as the API, fetched by the service worker | none |
| X-L-003 | Record viewer opens an Account the test created | 1 Account `sftools live <ts>`, deleted in `afterAll` |
| X-L-004 | REST tab `GET /services/data/v62.0/limits` | none |
| X-L-005 | Switch org in the header dropdown; next query hits the other org; persisted after reload | none |
| X-L-006 | Page opened on a stopped service worker: session check and query go through the real proxy | none |
| X-L-007 | Same for the record viewer | none |
| X-L-008 | A proxy that never answers holds requests for 2 s, then they go directly | none |
| X-L-009 | Proxy turned on but not installed: requests go directly at once | none |
| X-L-010 | A request held during an org switch reports the org it was made for | none |
| X-L-011 | DPoP sign-in opens Salesforce's login page with the code flow (stops there) | none |
| X-L-012 | Token endpoint blocked: Legacy offer, then the implicit flow (block simulated with a route) | none |
| X-L-013 | Callback page saves a connection from a real token without waiting for the proxy status | none |
| X-L-014 | Org switch stops a Data Import, names the org to check, aborts its Bulk Job | Up to 200 Accounts, deleted in `afterEach` |
| X-L-015 | Org switch stops a debug Apex run and names the org to check | 1 Account and debug setup, deleted in `afterEach` |
| X-L-016 | Unsaved query edit: Cancel keeps it, OK switches and makes it read-only | 1 Account, deleted in `afterEach` |
| X-L-017 | A write of over 30 seconds finishes through the proxy and is sent once | 1 Account, deleted in `afterEach` |
| X-L-018 | Turning the proxy off ends a running request at once, never sent again | 1 Account, deleted in `afterEach` |
| X-L-019 | Events and Debug Logs report a killed proxy and stream again after a reconnect | Debug setup and logs, deleted in `afterEach` |
| X-L-020 | Record Viewer save of a record deleted meanwhile shows Salesforce's error and keeps the edit | 1 Account, deleted by the test |
| X-L-021 | Same for a save in the Query tab | 1 Account, deleted by the test |
| X-L-022 | Query delete of a record that is already gone counts as deleted | 1 Account, deleted by the test |
| X-L-023 | An unknown object shows Salesforce's error, which isn't cached as its describe | none |
| X-L-024 | Flow cleanup and "Delete all trace flags" give the real count and name the refused row. The trace flag list is cut down to the test's own flags | 1 draft flow, 1 debug level and 2 trace flags, deleted in `afterEach` |
| X-L-025 | A page whose connection is removed in another window stays disconnected until the user picks an org | none |
| X-L-026 | The Record Viewer never saves to the other org after its connection is removed | 1 Account, deleted in `afterEach` |
| X-L-027 | A refused refresh token brings up the sign-in prompt and keeps every connection (both tokens made up) | 1 Account, deleted in `afterEach` |
| X-L-030 | A field added in the org is suggested in Query after a refresh in Schema (the added field is faked with a route) | none |
| X-L-031 | A refresh in one window reaches Query suggestions in another (same faked field) | none |
| X-L-032 | Each org keeps its own Query suggestions across a refresh and org switches (same faked field) | none |
| X-L-033 | Every object the Record Viewer describes at once stays in the cache | none |
| X-L-035 | Salesforce rejects one of two edited rows: only that row stays unsaved and is sent again | 2 Accounts, deleted in `afterEach` |
| X-L-036 | Edits made while a query save runs stay unsaved, and the next save sends them (the route only delays the save) | 2 Accounts, deleted in `afterEach` |
| X-L-040 | Proxy can't reach Salesforce: a DPoP sign-in code goes directly (fake code, so Salesforce refuses it) | none |
| X-L-041 | Same for a Bearer sign-in code | none |
| X-L-042 | Same for a Bearer renewal (fake refresh token) | none |
| X-L-043 | Same setup: a Legacy sign-in and renewal are never sent directly | none |
| X-L-044 | A Legacy sign-in waits for a proxy that is still starting, then uses the code flow (stops before Salesforce) | none |

The proxy tests (X-L-006..010, X-L-017..019, X-L-040..044) need `npm --prefix sftools-proxy ci`. They install the native host only in
the test's temporary browser profile (`live/native-host.ts`), so your own proxy install isn't touched.
"Through the proxy" is checked by the browser itself sending no request to Salesforce.

### VS Code live mode (`npm run test:vscode:live`)

`SFTOOLS_LIVE=1` makes `run-tests.mjs` point `sftools.sfPath` at the real `sf` (`which sf`, or
`SF_CLI_PATH`), skip the fake server, and run only `suite/live.test.ts`. It checks both aliases with
`sf` first and passes only their usernames, instance URLs and org IDs to the tests (no tokens). The
temporary workspace is a Salesforce project (`sfdx-project.json`, `.sf/config.json` with the primary org
as `target-org`), so switching the default org writes the workspace config, not the global sf config.

The webview's DOM isn't reachable from extension-host tests, so the tests send the webview's messages
(`storage:get`, `fetch`, `host:setDefaultOrg`) through the extension's real request handler, which
`activate()` returns only when `SFTOOLS_VSCODE_TEST=1` (set by `run-tests.mjs`). Org list, sf CLI calls,
token handling and HTTP are real; the webview-to-host channel is covered by the default suite.

| Test | Checks | Changes |
|------|--------|---------|
| VS-L-001 | Org list (connections) shows both orgs, primary is default, tokens stay in the host | none |
| VS-L-002 | Query on the default org returns real rows from the primary org | none |
| VS-L-003 | `setDefaultOrg` to the second org (project scope), queries follow it, then back | workspace `.sf/config.json` only (deleted with the workspace) |
| VS-L-004 | A failed org list refresh keeps the orgs, and they still work (`sfPath` points nowhere for the failure) | workspace settings only |

### VS Code window live mode (`npm run test:vscode:ui:live`)

`tests/vscode-ui/` starts a real VS Code with Playwright and uses the tools inside its webviews, with the
page objects from `tests/browser/pages`. VS Code runs with a throwaway profile and workspace. Its
dialogs are drawn inside the window (`window.dialogStyle: custom`), because Playwright can't click the
operating system's own dialogs. A VS Code window opens on screen during the run.

| Test | Checks | Changes in the org |
|------|--------|--------------------|
| VS-U-001 | Unsaved query edit: Cancel keeps it, OK switches and makes it read-only | 1 Account, deleted in `afterEach` |
| VS-U-002 | Deleting a query result asks first | 1 Account, deleted by the test |
| VS-U-003 | A Data Import asks first | 2 Accounts, deleted in `afterEach` |

### Network

The sandbox firewall used to develop these allows the orgs' `*.develop.my.salesforce.com` and
`*.develop.lightning.force.com` hosts, `login.salesforce.com` and `api.pubsub.salesforce.com`. Everything the
current live tests call is on the `*.my.salesforce.com` instance host, except the sign-in tests
(X-L-011, X-L-012), which open `login.salesforce.com`. Features that would need other hosts
(file downloads on `*.file.force.com`, Setup pages on `*.my.salesforce-setup.com`) aren't covered by the
live tests.

## Mock Infrastructure

### Shared Mocks

The `tests/shared/mocks/` directory contains mock infrastructure shared between unit and frontend tests:

```typescript
// MockRouter for API interception
import { MockRouter } from '../shared/mocks/index.js';

const router = new MockRouter();
router.onQuery(/query/, records, metadata);
```

### Mock Scenarios

Pre-built scenarios for common test cases:

```typescript
import { EventsChannelsScenario } from '../shared/mocks/mock-scenarios.js';

const router = new MockRouter();
router.usePreset(EventsChannelsScenario);
```

## Best Practices

### Unit Tests

1. **Reset mocks in beforeEach** - Always call `chromeMock._reset()`
2. **Test one thing per test** - Keep tests focused
3. **Use descriptive names** - `it('returns empty array when no connections')`
4. **Test edge cases** - null, undefined, empty arrays, errors

### Integration Tests

1. **Use TestDataManager** - Always cleanup created records
2. **Use unique names** - Prevent collisions with `uniqueName()`
3. **Include test IDs** - Follow the `X-I-xxx` convention

### Frontend Tests

1. **Set up mocks in beforeEach** - Create MockRouter and call `setupMocks()`
2. **Get context first** - Use `getTestContext()` and `createPageObjects()`
3. **Use page objects** - Don't interact with DOM directly
4. **Use Vitest expect** - Standard `expect(x).toBe(y)` syntax

## Debugging Tests

### Unit Tests

```bash
npm run test:unit -- --reporter=verbose
npm run test:unit -- -t "my test name"
```

### Frontend Tests

```bash
# Filter tests
npm run test:frontend -- -t "Query"

# Watch mode for iterating
npm run test:frontend:watch
```

### Common Issues

| Problem | Solution |
|---------|----------|
| Chrome mock not working | Ensure `chromeMock._reset()` in beforeEach |
| Integration: `INVALID_AUTH_HEADER` on every test | `.env.test` holds a redacted token from an old script; rerun `npm run test:refresh-token -- <alias>` |
| Integration: "access token ... expired or invalid" | `npm run test:refresh-token -- <alias>` (writes `SF_TEST_ORG` so later runs refresh themselves) |
| Integration/live: `storage limit exceeded` | The org's data storage is full; free some (Setup > Storage Usage) |
| Integration: E-I-013..016 skipped | `sf project deploy start -d test-metadata -o <alias>` |
| Live: "No authorization information found" | Log in to the org with the alias (see Live Salesforce Orgs) |
| Frontend test timeout | Check MockRouter patterns |
| Mock not matching | Check URL pattern in MockRouter |
| Vite server port in use | Nothing to do: the run takes the next free port. `VITE_PORT` changes the preferred port |
| Extension suite: "Extension build not found" | Run `npm run build` (or `npm run test:extension`) |
| Extension suite: CORS modal in the app | A Salesforce call wasn't mocked; the default route returns an empty result |
| VS Code suite: renderer crashed (code 5) | Small `/dev/shm`; keep `--disable-dev-shm-usage` in `run-tests.mjs` |
| VS Code suite: `Could not resolve "faye"` | `npm --prefix sftools-proxy install` |

## Adding New Tests

### For new src/lib/ function

1. Create test file based on source location:
   - `src/api/*` → `tests/unit/api/my-function.test.ts`
   - `src/auth/*` → `tests/unit/auth/my-function.test.ts`
   - `src/lib/*` → `tests/unit/lib/my-function.test.ts`
2. Import the function and mocks
3. Write tests covering happy path, edge cases, errors

### For new component feature (E2E)

1. Create `tests/browser/specs/feature/my-feature.test.ts`
2. Set up mocks in `beforeEach()`
3. Use `getTestContext()` and `createPageObjects()`
4. Use page objects for interactions

### For new API integration

1. Create `tests/integration/feature.test.ts`
2. Use `TestDataManager` for cleanup
3. Include test ID in describe block
