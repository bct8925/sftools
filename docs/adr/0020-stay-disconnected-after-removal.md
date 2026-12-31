# Stay disconnected when the active connection is removed

Decided: 2026-12-31, by Brian Taylor

When a window's active connection is removed, the page stays disconnected until the user picks another one, instead of switching to another org by itself.

## Options considered

- **Switch to another org and say so.** This saves a click, but later work could reach an org the user didn't choose.
