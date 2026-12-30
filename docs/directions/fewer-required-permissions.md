# sftools may ask for fewer permissions at install

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

Issue 117 asks to make some permissions optional and to turn features on or off based on what the user allowed.

- **Ready today:** Salesforce site access is already optional, and `src/lib/host-access.ts` shows the pattern: check, ask on a click, and carry on if refused. Native messaging, which only proxy users need, is still required for everyone.
- **Cost later:** ask for native messaging when the user turns the proxy on, and check for it before each connection. Before release, test that people who already use the proxy keep working after the update. The March 2026 commit on the `import` branch has a first try.
- **Time to act when:** a company or the Chrome Web Store objects to a permission, or a new feature needs another one.
