# Permission Justifications

| Permission | Justification |
|------------|---------------|
| `sidePanel` | The extension UI opens in Chrome's side panel. |
| `activeTab` | Used for two features: (1) Reading the current tab URL when user right-clicks the extension icon to open the Record Viewer, extracting record ID and object type. (2) Reading the current Salesforce domain when adding a new connection, to set the correct login URL. No content is injected. |
| `storage` | Stores OAuth tokens, connection info (instance URLs, labels), user preferences (theme), and cached Salesforce metadata (object/field definitions). Data stays in Chrome storage and is not transmitted externally. |
| `unlimitedStorage` | Allows caching Salesforce object metadata without hitting Chrome's default 10MB storage limit. Large orgs with many custom objects can exceed this limit. Data remains local. |
| `contextMenus` | Adds "View/Edit Record" option when right-clicking the extension icon on Salesforce record pages. |
| `notifications` | Shows confirmation messages for actions like record updates or errors parsing URLs. |
| `nativeMessaging` | Communicates with an optional locally-installed proxy for Platform Events streaming (gRPC) and PushTopics (CometD). The proxy can also carry OAuth sign-in and token refresh requests. The proxy runs on localhost. Not required for core functionality. |

## Host Permissions

| Permission | Justification |
|------------|---------------|
| `optional_host_permissions`: `https://*.salesforce.com/*`, `https://*.force.com/*` | Optional. Requested with `chrome.permissions.request` only when the user signs in without the local proxy, and only from the user's click. Lets the extension service worker call the user's Salesforce OAuth token endpoint and REST/Tooling/Bulk APIs directly, which Salesforce's CORS rules otherwise block. This enables the authorization code flow with PKCE, refresh token rotation, and DPoP-bound sessions, which Salesforce requires of connected apps. No content scripts are injected, and Salesforce pages are never read or modified. Users can decline: sign-in then works through the local proxy or a "Legacy" session type that uses no site access. |

### Chrome Web Store dashboard text (host permission justification field)

> Optional, requested only when the user signs in without the local proxy. Lets the extension call the user's Salesforce OAuth token endpoint and APIs directly, which Salesforce's CORS rules otherwise block. This enables PKCE, refresh token rotation and DPoP-bound sessions. No content scripts; Salesforce pages are never read or modified.
