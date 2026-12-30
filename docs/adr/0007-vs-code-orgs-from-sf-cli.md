# In VS Code, take orgs from the Salesforce CLI and keep tokens out of the UI

Decided: 2026-11-12, by Brian Taylor

The VS Code extension has no sign-in of its own. It uses the orgs the user has already authorized with the `sf` CLI. The UI only gets a placeholder token. The extension host swaps in the real one, and only for requests to that org's own address.

Salesforce developers already have VS Code set up with the CLI and sign in to their orgs through it, so there is no need to duplicate those connections in sftools.

## Consequences

- VS Code users need the `sf` CLI installed.
- Connections can't be added, edited or removed in Settings the way they are in Chrome.
