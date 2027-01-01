# Send user data only to Salesforce, with no sftools server or analytics

Decided: on or before 2026-01-18, by Brian Taylor

sftools stores its data on the user's device and talks only to Salesforce. This follows corporate standards, keeps the project open, and avoids liability for other people's data. The privacy policy promises it to users.

## Consequences

- A feature that needs a server of ours, usage tracking or a third-party service goes against this decision and the privacy policy.
