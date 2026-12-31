# Background - sftools Service Worker

> **Parent context**: This extends [../../CLAUDE.md](../../CLAUDE.md)

## Overview

This directory contains the **Chrome Extension Service Worker** (Manifest V3 background script). It handles message routing, OAuth token management, native messaging with the local proxy, and context menu actions.

## Directory Structure

```
background/
├── background.ts       # Main message router and handlers
├── auth.ts            # OAuth token exchange and refresh (PKCE verifier, rotation)
├── dpop.ts            # DPoP proofs (RFC 9449), per-install ES256 key in IndexedDB
├── proxy-route.ts     # Proxy first, and when a request may go directly instead
├── native-messaging.ts # Chrome Native Messaging to proxy
└── debug.ts           # Debug logging utilities
```

## Architecture

The service worker acts as a central hub:

```
┌─────────────┐     ┌─────────────────────┐     ┌───────────────┐
│ Extension   │────▶│  Service Worker     │────▶│ Local Proxy   │
│ Pages       │     │  (background.ts)    │     │ (Node.js)     │
└─────────────┘     └─────────────────────┘     └───────────────┘
                              │
                              ▼
                    ┌─────────────────────┐
                    │  Salesforce API     │
                    └─────────────────────┘
```

## Key Files

### background.ts - Message Router

The main entry point that routes messages from extension pages to appropriate handlers:

```typescript
// Message type definitions
type BackgroundRequest =
  | FetchRequest
  | ConnectProxyRequest
  | DisconnectProxyRequest
  | CheckProxyConnectionRequest
  | GetProxyInfoRequest
  | TokenExchangeRequest
  | SubscribeRequest
  | UnsubscribeRequest
  | GetTopicRequest
  | GetSchemaRequest;

// Handler map pattern
const handlers: Record<string, (request: BackgroundRequest) => Promise<ProxyResponse>> = {
  fetch: handleFetch,
  connectProxy: () => connectNative(),
  disconnectProxy: () => { disconnectNative(); return Promise.resolve({ success: true }); },
  checkProxyConnection: async () => { await startupRoutable; return { success: true, ...getProxyInfo() }; },
  getProxyInfo: async () => { await startupConnect; return { success: true, ...getProxyInfo() }; },
  tokenExchange: handleTokenExchange,
  subscribe: proxyRequired(handleSubscribe),
  unsubscribe: proxyRequired(handleUnsubscribe),
  getTopic: proxyRequired(handleGetTopic),
  getSchema: proxyRequired(handleGetSchema),
};

// Message listener
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  const handler = handlers[request.type];
  if (!handler) return false;

  Promise.resolve(handler(request))
    .then(sendResponse)
    .catch(error => sendResponse({ success: false, error: error.message }));
  return true; // Async response
});
```

**Key Features:**
- Handler map pattern for clean message routing
- `proxyRequired` wrapper for handlers that need proxy connection
- Automatic 401 handling with token refresh
- Context menu setup for "View/Edit Record"
- Auto-connect to proxy on startup (if enabled); `getProxyInfo` waits for it, so a page that wakes the service worker gets the final answer

#### Request Routing

The `fetch`, `tokenExchange` and `checkProxyConnection` handlers first wait for the auto-connect, up to one shared limit of 2 seconds from the service worker's start. Each `fetch` send then goes through `sendThroughProxy` (`proxy-route.ts`), and directly only when:

- the proxy is not connected, or never got the request (anything but a `MaybeSentError`)
- the proxy never connected to Salesforce (`notSent`). The proxy stays connected, and is skipped for that origin for 30 seconds

Any other failure may have reached Salesforce (`maybeSent`), so nothing sends it again. The CORS probe applies only to the direct route.

Token requests use the same `sendThroughProxy`, in `sendTokenRequest` (`auth.ts`), but may go directly only for a DPoP or Bearer session with site access. Legacy sessions, and sessions without site access, use the proxy or fail. Site access is checked first because a direct request without it can still reach Salesforce and use up the single-use code or refresh token, while CORS hides the answer.

### auth.ts - OAuth Token Management

Handles OAuth flows in the service worker context:

```typescript
// Exchange authorization code for tokens
exchangeCodeForTokens(
  code: string,
  redirectUri: string,
  loginDomain: string,
  clientId: string
): Promise<TokenExchangeResult>

// Refresh expired access token
refreshAccessToken(
  connection: SalesforceConnection
): Promise<TokenRefreshResult>

// Update stored token after refresh
updateConnectionToken(
  connectionId: string,
  accessToken: string,
  refresh?: { refreshToken?: string; tokenType?: TokenType; usedRefreshToken?: string }
): Promise<SalesforceConnection | null>

// Clear all auth tokens
clearAuthTokens(): Promise<void>
```

**Key Features:**
- Mutex pattern to prevent concurrent refresh attempts per connection
- Goes through the proxy, or directly with site access when the proxy never sent the request
- Handles both exchange and refresh flows

### native-messaging.ts - Proxy Communication

Manages the Native Messaging connection to the local proxy:

```typescript
// Connect to native host with init handshake
connectNative(): Promise<InitResponse>

// Disconnect from native host
disconnectNative(): void

// Send request to proxy
sendProxyRequest(message: ProxyRequest): Promise<ProxyResponse>

// Check connection status
isProxyConnected(): boolean

// Get connection info
getProxyInfo(): { connected: boolean; httpPort: number | null; hasSecret: boolean }
```

**Key Features:**
- Request-response pattern with IDs and timeouts: 30 s, or 4 minutes for requests to Salesforce (`SALESFORCE_TIMEOUT_MS`), which stay under Chrome's 5-minute limit for one request
- Once a message is posted to the port, every failure (timeout, disconnect, unreadable response, REST answer with no HTTP status) is `maybeSent` (`src/lib/maybe-sent.ts`): it may have reached Salesforce, so nothing sends it again, and the service worker does not fall back to the direct route. Fall back only when the request was never handed over, or the proxy answered `notSent: true` (it never connected to Salesforce, so sending directly is safe)
- Every status change is sent to all pages as a `proxyStatus` message, including an unexpected disconnect
- Streaming event forwarding (`streamEvent`, `streamError`, `streamEnd`)
- Large payload handling via HTTP server
- Automatic reconnection handling

### debug.ts - Debug Utilities

```typescript
// Conditional debug logging
debugInfo(...args: unknown[]): void

// Enabled via storage flag
// chrome.storage.local.set({ debugEnabled: true })
```

## Message Types

### Fetch Requests

```typescript
// Request to Salesforce; the service worker picks the route
{ type: 'fetch', url: string, options: RequestInit, connectionId?: string }
```

### Proxy Connection

```typescript
// Connect to proxy
{ type: 'connectProxy' }

// Disconnect from proxy
{ type: 'disconnectProxy' }

// Check connection status
{ type: 'checkProxyConnection' }

// Get full proxy info
{ type: 'getProxyInfo' }

// Sent by the service worker to every page when the status changes
{ type: 'proxyStatus', connected: boolean, httpPort: number | null, version: string | null }
```

### OAuth

```typescript
// Exchange code for tokens
{
  type: 'tokenExchange',
  code: string,
  redirectUri: string,
  loginDomain: string,
  clientId: string
}
```

### Streaming (Proxy Required)

```typescript
// Subscribe to channel
{
  type: 'subscribe',
  accessToken: string,
  instanceUrl: string,
  channel: string,
  replayPreset?: string,
  replayId?: string | number
}

// Unsubscribe from channel
{ type: 'unsubscribe', subscriptionId: string }

// Get topic metadata
{
  type: 'getTopic',
  accessToken: string,
  instanceUrl: string,
  topicName: string,
  tenantId: string
}

// Get event schema
{
  type: 'getSchema',
  accessToken: string,
  instanceUrl: string,
  schemaId: string,
  tenantId: string
}
```

## Sending Messages

From extension pages, use `chrome.runtime.sendMessage`:

```typescript
// Simple fetch
const response = await chrome.runtime.sendMessage({
  type: 'fetch',
  url: 'https://org.salesforce.com/services/data/v62.0/query',
  options: {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  },
  connectionId: activeConnection.id
});

// Connect to proxy
const result = await chrome.runtime.sendMessage({ type: 'connectProxy' });
if (result.success) {
  console.log('Connected, HTTP port:', result.httpPort);
}
```

## 401 Handling

The service worker automatically handles 401 responses:

1. Receives 401 from Salesforce API
2. Checks if connection has refresh token and proxy is connected
3. Calls `refreshAccessToken()` with mutex to prevent concurrent refreshes
4. Updates stored token via `updateConnectionToken()`
5. Retries original request with new token
6. If refresh fails, returns `{ authExpired: true, connectionId: '...' }`

### DPoP and refresh token rotation

- Token requests (`exchangeCodeForTokens`, `refreshAccessToken`) go through the proxy, or directly when the user granted Salesforce host access (`canReachTokenEndpoint`). Legacy sessions (`sessionType: 'Legacy'`) use the proxy only (`proxyOnly`). A direct request that Chrome blocks despite granted access (e.g. admin `runtime_blocked_hosts`) fails with an error pointing to the proxy or Legacy. They send a `DPoP` proof; a `use_dpop_nonce` answer is retried once with the server nonce. `token_type` from the response is stored on the connection as `tokenType`.
- `fetch` wraps its request function (both routes) in `withDpop`: a request with `Authorization: DPoP <token>` gets a fresh proof (with `ath`), and a 401 `use_dpop_nonce` challenge is retried once. Bearer requests are untouched.
- Refresh tokens are single-use (rotation). `refreshAccessToken` reads the newest refresh token from storage and saves the rotated tokens inside the mutex. `handle401WithRefresh` retries with the stored token when the failed request used a token a refresh already replaced (`isReplacedAccessToken`), instead of refreshing again. A sign-in saved while a refresh is in flight wins: the refresh saves nothing over it and returns its tokens.

### Expired sessions that look like CORS errors

Salesforce sends 401 responses without CORS headers, so in the `fetch` handler an expired token fails as a network error (`Failed to fetch`, status 0), the same as a missing CORS entry. When an authenticated `fetch` request fails that way, `fetchWithRetry` probes the org's unauthenticated `/services/data/` endpoint (`isOriginAllowed`). If the probe gets any response, CORS is configured, so the failure is treated as a 401 and goes through `handle401WithRefresh`. If the probe also fails, the status 0 error is returned and the CORS modal shows as before. Proxy requests skip the probe.

```typescript
// Automatic 401 handling in fetchWithRetry
async function fetchWithRetry(
  fetchFn: (headers: Record<string, string>) => Promise<Response>,
  convertFn: (response: Response) => Promise<FetchResponse>,
  headers: Record<string, string> | undefined,
  connectionId: string | undefined
): Promise<FetchResponse> {
  const response = await fetchFn(headers || {});
  const converted = await convertFn(response);

  return await handle401WithRefresh(
    converted,
    connectionId,
    hasAuth,
    async (newAccessToken: string) => {
      // Retry with new token
      const retryResponse = await fetchFn({
        ...headers,
        Authorization: `Bearer ${newAccessToken}`,
      });
      return convertFn(retryResponse);
    }
  );
}
```

## Context Menu

The service worker sets up context menu items:

```typescript
chrome.runtime.onInstalled.addListener(() => {
  // Parent menu on Salesforce pages
  chrome.contextMenus.create({
    id: 'sftools-parent',
    title: 'sftools',
    contexts: ['page'],
    documentUrlPatterns: ['*://*.my.salesforce.com/*', '*://*.lightning.force.com/*'],
  });

  // View/Edit Record action
  chrome.contextMenus.create({
    id: 'view-edit-record',
    parentId: 'sftools-parent',
    title: 'View/Edit Record',
    contexts: ['page'],
    documentUrlPatterns: ['*://*.my.salesforce.com/*', '*://*.lightning.force.com/*'],
  });
});
```

## Streaming Events

The proxy forwards streaming events through the service worker:

```typescript
// Received from proxy
{ type: 'streamEvent', subscriptionId: string, event: object }
{ type: 'streamError', subscriptionId: string, error: string }
{ type: 'streamEnd', subscriptionId: string }

// Forwarded to extension pages
chrome.runtime.sendMessage(msg).catch(() => { /* ignore */ });
```

Listen in extension pages:

```typescript
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'streamEvent') {
    console.log('Event received:', message.event);
  }
});
```

## Best Practices

### MUST Follow

1. **Return `true` for async handlers** - Required for `sendResponse` to work
2. **Handle disconnections** - Clean up pending requests on disconnect
3. **Use mutex for token refresh** - Prevent concurrent refresh attempts
4. **Always include `connectionId`** - Required for proper 401 handling

### SHOULD Follow

1. **Use handler map pattern** - Clean routing without switch statements
2. **Wrap proxy-required handlers** - Use `proxyRequired` helper
3. **Handle timeouts** - Set reasonable timeouts for native messages
4. **Forward streaming events** - Don't process them in service worker

### SHOULD NOT

1. **Don't hold large state** - Service workers can restart
2. **Don't use fetch for internal messages** - Use `chrome.runtime.sendMessage`
3. **Don't block on synchronous operations** - Keep handlers async

## Testing

Service worker code can be tested via:

1. **Unit tests** - Mock `chrome.runtime.sendMessage` responses
2. **Manual testing** - Use Chrome DevTools > Extensions > Service Worker
3. **Debug logging** - Enable via `chrome.storage.local.set({ debugEnabled: true })`
