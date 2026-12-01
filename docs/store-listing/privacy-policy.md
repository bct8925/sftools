# Privacy Policy for sftools

**Last Updated:** December 1, 2026

## Overview

sftools is a Chrome browser extension that provides developer tools for Salesforce. This privacy policy explains what data the extension accesses, how it is used, and how it is stored.

## Data Collection and Usage

### What We Collect

sftools collects and stores the following data locally on your device:

1. **Salesforce OAuth Tokens**
   - Access tokens and refresh tokens obtained through Salesforce's standard OAuth 2.0 flow
   - Used solely to authenticate API requests to your Salesforce org(s)
   - Refresh tokens are rotated: each refresh replaces the stored refresh token with a new one

2. **Sign-in Keys**
   - A DPoP key pair (RFC 9449), generated on your device when the extension first needs it. DPoP sessions are bound to this key, so a copied token is useless without it. The private key is created as non-extractable: it can sign requests but cannot be read or exported, even by the extension
   - A PKCE code verifier (RFC 7636), kept only while a sign-in is in progress and removed when it completes

3. **Connection Information**
   - Salesforce instance URLs (e.g., yourorg.my.salesforce.com)
   - Connection labels you assign to identify your orgs
   - Timestamps for when connections were created and last used
   - The session type you choose for each connection (DPoP, Bearer, or Legacy)

4. **User Preferences**
   - Theme preference (light, dark, or system)
   - Saved queries and code snippets (optional feature)

### What We Do NOT Collect

- We do not collect personal information (name, email, address)
- We do not collect browsing history
- We do not collect analytics or usage data
- We do not collect the content of your Salesforce data
- We do not use cookies or tracking technologies

## Data Storage

All data is stored locally on your device. Tokens, connections, and preferences use Chrome's built-in storage API (`chrome.storage.local`). The DPoP key pair is stored in the extension's IndexedDB, because cryptographic keys can't be kept in `chrome.storage`. Your data:

- Never leaves your device except when communicating directly with Salesforce APIs
- Is not transmitted to any third-party servers
- Is not shared with any third parties
- Is automatically removed when you uninstall the extension

## Third-Party Services

sftools communicates only with Salesforce APIs:

- **Salesforce REST API** - For queries, record operations, and metadata
- **Salesforce Tooling API** - For Apex execution and debug logs
- **Salesforce Bulk API v2** - For CSV data import operations
- **Salesforce OAuth Endpoints** - For authentication (authorization, token, and user info endpoints)

No other third-party services receive any data from this extension.

## Optional Salesforce Site Access

When you sign in without the local proxy, sftools asks Chrome for optional access to Salesforce sites (`https://*.salesforce.com/*` and `https://*.force.com/*`). Chrome describes this as "Read and change your data on sites in salesforce.com and force.com". sftools uses it only to:

- Call your org's OAuth token endpoint directly, which Salesforce's cross-origin (CORS) rules otherwise block. This enables secure sign-in with PKCE, refresh tokens, and DPoP
- Send the API requests you make in sftools to your org, without needing a CORS entry in Salesforce Setup

sftools does not inject scripts into Salesforce pages, and does not read or change the pages you browse. The access is optional: you can decline it, or remove it at any time from the extension's details page in Chrome. Without it, you can sign in through the local proxy, or with a Legacy session that doesn't use site access.

## Optional Local Proxy

sftools includes an optional local proxy for advanced streaming capabilities (Platform Events, PushTopics). It can also carry sign-in and token refresh requests to Salesforce. This proxy:

- Runs entirely on your local machine (localhost)
- Does not transmit data to external servers
- Is not required for core functionality
- Must be manually installed and enabled by the user

## Permissions Explained

| Permission | Why We Need It |
|------------|----------------|
| `sidePanel` | Opens the extension in Chrome's side panel |
| `activeTab` | Reads the current tab URL to detect Salesforce login domains for authentication and to enable the "View Record" feature |
| `storage` | Stores your connections, preferences, and cached metadata locally |
| `unlimitedStorage` | Allows caching object metadata for large Salesforce orgs |
| `contextMenus` | Adds "View/Edit Record" to the extension's right-click menu |
| `notifications` | Shows brief confirmations for actions like saving records |
| `nativeMessaging` | Communicates with the optional local proxy for streaming, sign-in, and token refresh |
| Optional Salesforce site access (`https://*.salesforce.com/*`, `https://*.force.com/*`) | Requested only when you sign in without the proxy. Lets sftools reach your org's OAuth token endpoint and APIs directly. No scripts are injected into Salesforce pages. See [Optional Salesforce Site Access](#optional-salesforce-site-access) |

## Data Retention

- Data is retained until you remove a connection or uninstall the extension
- You can delete individual connections at any time through Settings
- All stored data (connections, history, favorites, and settings) can be exported to a local JSON file or imported from a previous export via the Data Management section in Settings — no data ever leaves your device during this process
- Uninstalling the extension removes all stored data, including the DPoP key

## Security

- OAuth tokens are stored locally using Chrome's extension storage API (`chrome.storage.local`), sandboxed to this extension
- All tokens are transmitted exclusively over HTTPS to Salesforce endpoints
- The extension does not have access to your Salesforce password
- Authorization uses Salesforce's standard OAuth 2.0 flow, with PKCE so an intercepted authorization code can't be exchanged by anyone else
- DPoP sessions (the default) bind tokens to a non-extractable key on your device, so a copied token can't be used elsewhere
- Refresh tokens are rotated on every use
- Tokens are never disclosed to third parties or transmitted to non-Salesforce servers

## Children's Privacy

sftools is a developer tool intended for professional use. It is not directed at children under 13 years of age.

## Changes to This Policy

We may update this privacy policy from time to time. Changes will be reflected in the "Last Updated" date at the top of this document.

## Contact

If you have questions about this privacy policy or the extension's data practices, please open an issue on our GitHub repository.

---

## Summary

**sftools stores your Salesforce connection information locally on your device. It only communicates with Salesforce APIs. No data is sent to third parties or collected for analytics.**
