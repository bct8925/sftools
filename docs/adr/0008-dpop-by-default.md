# Make DPoP the default session type, even though it can't stream

Decided: 2026-12-01, by Brian Taylor

Salesforce will require a proof-of-possession control before a connected app can be installed in a new org (enforced March 30, 2027). DPoP meets that by tying the token to a key on the user's device. Salesforce's streaming APIs rejected DPoP tokens when tested, so a user who needs streaming can pick Bearer for that connection.

## Options considered

- **A refresh token IP allowlist:** Salesforce accepts it as the control, but it can't work for a browser extension.

## Consequences

- On a DPoP connection, Events can publish but not subscribe, and Debug Logs checks for new logs every 10 seconds instead of streaming.
- An app that requires DPoP can't be used with Bearer or Legacy sessions, so it can't stream at all.
