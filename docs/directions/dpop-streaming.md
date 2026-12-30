# Salesforce may accept DPoP for streaming

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

Salesforce's streaming APIs reject DPoP tokens today, while its REST API accepts them. Salesforce is also moving connected apps toward DPoP, so streaming may follow. That would remove the main reason to pick a Bearer session.

- **Ready today:** one check, `supportsStreaming()` in `src/lib/streaming-support.ts`, turns streaming off for DPoP connections in both Events and Debug Logs. The proxy has nothing ready: its gRPC and CometD clients send a plain token with no DPoP proof.
- **Cost later:** the proxy has to send proofs, but the key that signs them can't leave the extension's service worker, so the two must work together on each proof. Then remove the check, the 10-second polling and the notices, and decide whether Bearer stays.
- **Time to act when:** Salesforce documents DPoP support for the Pub/Sub API or CometD, or a test with a DPoP token succeeds.
