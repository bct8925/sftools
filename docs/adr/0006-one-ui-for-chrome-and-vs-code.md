# Share one UI between Chrome and VS Code, behind a platform layer

Decided: 2026-11-12, by Brian Taylor

The same React app runs in the Chrome extension and the VS Code extension. Anything that depends on where it runs, such as storage, messaging, opening pages and saving files, goes through one interface in `src/platform`, so the tools themselves stay the same in both.

## Options considered

- **Native VS Code editor tabs instead of Monaco:** built first, then dropped, because it split each tool's input and output across the window. Monaco stays inside the panel and takes its colors, syntax and suggestions from VS Code.

## Consequences

- Shared UI code must not call `chrome.*` or VS Code directly when the platform layer covers it. Chrome-only code, such as sign-in, still calls `chrome.*`.
- A tool that depends on something only one platform has must check for it.
