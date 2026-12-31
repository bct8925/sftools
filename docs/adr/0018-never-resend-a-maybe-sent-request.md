# Never resend a request that may have reached Salesforce

Decided: 2026-12-30, by Brian Taylor

When a request through the proxy timed out, sftools used to send it again directly. Salesforce could still be working on the first one, so a write or an Apex run could happen twice. Now sftools never sends such a request again on its own. It tells the user that the request may have gone through and to check before trying again.

## Consequences

- A request goes from the proxy to the direct route only when it is certain that it never reached Salesforce.
- The direct route doesn't fully follow this yet: after a network failure, a write can still be sent twice (issue 184).
