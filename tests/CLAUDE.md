# Testing - sftools

> **Parent context**: This extends [../CLAUDE.md](../CLAUDE.md)
> **Test coverage matrix**: See [TEST_SCENARIOS.md](TEST_SCENARIOS.md) for all test IDs and scenarios

## Overview

| Aspect | Details |
|--------|---------|
| **Unit Tests** | Vitest with jsdom, Chrome API mocks, TypeScript |
| **Integration Tests** | Vitest with real Salesforce API calls |
| **Frontend Tests** | Vitest with Playwright, headless browser, mocked APIs |
| **Extension Tests** | Vitest with Playwright, the built extension loaded into Chromium (real service worker and `chrome.*`), Salesforce mocked at the network layer |
| **VS Code Tests** | Mocha in a real VS Code extension host (`@vscode/test-electron`), fake `sf` CLI and fake Salesforce server |

All suites except the VS Code extension-host tests (mocha inside VS Code) use Vitest and are visible in VSCode's Testing panel.

## Quick Commands

```bash
# Unit tests
npm run test:unit                        # Run all unit tests
npm run test:unit -- auth.test.ts        # Run specific file
npm run test:unit:watch                  # Watch mode
npm run test:unit:coverage               # With coverage report

# Integration tests (requires .env.test)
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

# VS Code extension-host tests (real VS Code)
npm run test:vscode                      # Build the VS Code extension, then run all
npm --prefix vscode run test:run         # Run against the existing build
VSCODE_TEST_GREP="side bar" npm run test:vscode   # Filter by test title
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
├── integration/              # Vitest integration tests (node)
│   ├── setup.ts              # Salesforce client, TestDataManager
│   ├── apex.test.ts
│   ├── query.test.ts
│   └── ...
│
├── browser/                  # Vitest browser tests (Playwright)
│   ├── setup.ts              # Vite server, browser lifecycle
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
│   │   └── monaco-helpers.ts
│   └── services/
│       ├── extension-loader.ts   # loadExtension() for the extension suite
│       ├── headless-loader.ts
│       └── salesforce-client.ts
│
├── extension/                # Real extension in Chromium (npm run test:extension)
│   ├── global-setup.ts       # Fails fast when dist/ isn't built
│   ├── setup.ts              # Loads the extension per file, fresh page per test
│   ├── test-utils.ts         # openApp, openRecord, setupMocks, page objects
│   └── specs/                # app-shell, query, record, rest-api, settings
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

Requires `.env.test` file in project root:

```
SF_ACCESS_TOKEN=your_session_token
SF_INSTANCE_URL=https://your-org.my.salesforce.com
```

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
      Name: testData.uniqueName('TestAccount')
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
    └── setup.ts (beforeAll/afterAll)
        ├── Starts Vite dev server (port 5174)
        ├── Launches headless Chromium via Playwright
        ├── Injects Chrome API mocks
        └── Creates fresh page per test (beforeEach)
```

### Configuration

```typescript
// vitest.config.browser.ts
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/browser/**/*.test.ts'],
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
| Integration test fails | Check `.env.test` credentials |
| Frontend test timeout | Check MockRouter patterns |
| Mock not matching | Check URL pattern in MockRouter |
| Vite server port conflict | Set `VITE_PORT=5175` env var |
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
