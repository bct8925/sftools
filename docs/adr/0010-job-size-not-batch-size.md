# Split a Data Import by Job Size, not Batch Size

Decided: 2026-03-25, by Brian Taylor

Salesforce's Bulk API v1 let the user set a batch size, which broke one job into batches. Bulk API v2, which Data Import uses, has no such setting. To give users similar control, sftools lets them set a Job Size and splits a larger file into several jobs of that size.

## Options considered

- **Bulk API v1, with a real batch size:** built in March 2026, then dropped. Its endpoints don't support CORS, so it needed the proxy, and only a minority of users have that. v2 is newer and works for everyone, and the main version should be the one most people can use.

## Consequences

- Job Size and Batch Size are different things, so don't use one name for the other.
- One import can create several Salesforce jobs, so sftools has to combine their results.
