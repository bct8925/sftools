# Give each sftools window its own active connection

Decided: 2026-01-06, by Brian Taylor

Users work in several orgs, or in several tools, at the same time. So each open side panel or tab keeps its own active connection, and switching org in one doesn't change the others.

## Consequences

- The active connection is not shared state. A request has to carry the connection it was made for.
