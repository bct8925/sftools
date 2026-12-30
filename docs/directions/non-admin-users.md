# sftools may need to work well for users who aren't admins

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

Some users can't use Salesforce's Tooling API. For them the formula editor doesn't load and Apex debug logs don't work (issue 29). Brian noted there that sftools needs to consider the user's permissions, turn off or work around what they can't use, and handle it gracefully.

- **Ready today:** nothing yet. A tool can only be turned off for a missing sign-in or a missing proxy (`requiresAuth` and `requiresProxy` in `FEATURES`). Nothing checks what the user may do in the org.
- **Cost later:** find out the user's access for each connection, add it to the checks on the home screen and shortcuts, and handle it inside tools where only one part needs more access, such as the formula editor.
- **Time to act when:** more non-admin users report failures, or a new tool needs access that many users lack.
