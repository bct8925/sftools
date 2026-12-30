# Salesforce is retiring the implicit flow

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

Salesforce is retiring the implicit flow (it calls it the user-agent flow). A third-party post gives February 20, 2027, but we haven't confirmed that date with Salesforce. Legacy sessions depend on this flow when there is no proxy.

- **Ready today:** only Legacy without the proxy uses it. DPoP, Bearer, and Legacy with the proxy all use the code flow.
- **Cost later:** remove the implicit path from `src/auth/start-authorization.ts`, `src/lib/app-utils.ts` and the callback page, and make Legacy require the proxy. Users whose admin blocks site access and who don't have the proxy would have no way to sign in. Saved Legacy connections made this way can't renew, so they stop when their token expires.
- **Time to act when:** Salesforce confirms a date, or Legacy sign-ins without the proxy start to fail.
