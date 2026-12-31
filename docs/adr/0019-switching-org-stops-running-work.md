# Stop running work when the user switches org

Decided: 2026-12-30, by Brian Taylor

Work with several steps, such as a Data Import or Apex with debug on, used to look up the active connection at each step. If the user switched org partway, the remaining steps went to the new org. Now a switch in a window stops the work running there, and no later step goes to the new org. This extends [0013](0013-active-connection-per-window.md), which covers single requests.

## Options considered

- **Let the work finish in the old org:** stopping was judged safer.

## Consequences

- Some of the work may already have gone through. sftools names the org to check, and checking is up to the user.
- A write already on its way shows as stopped, even if it succeeded. A stopped Data Import shows no partial results.
- sftools tries to abort a running Bulk Job in the org where it started.
- Switching back doesn't resume the work.
