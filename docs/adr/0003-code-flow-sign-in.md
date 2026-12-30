# Sign in with the code flow and PKCE, and keep the implicit flow only for Legacy

Decided: 2026-12-01, by Brian Taylor

From March 30, 2027, Salesforce blocks installing a connected app in a new org unless it uses PKCE, refresh token rotation and a proof-of-possession control. So Chrome sign-in uses the authorization code flow with PKCE and keeps each new refresh token. It reaches Salesforce through the proxy or, without it, through optional site access.

Legacy sessions keep the older sign-in for browsers where site access is missing or blocked by an admin. They use the proxy, or the implicit flow when there is no proxy.

## Options considered

- **Code flow only with the proxy, implicit flow without it:** the earlier design. The implicit flow can't use PKCE or renew a session. Optional site access removed the need for it.
- **Fall back to the implicit flow on its own:** tried first, then dropped. A user could change session type and nothing would change, with no warning. Now sign-in fails with a clear error and offers Legacy.
- **Device flow:** needs a second device or browser window, which is a poor fit for an extension.
