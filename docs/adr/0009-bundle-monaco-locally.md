# Bundle Monaco in the extension, with no remote loader

Decided: 2026-04-06, by Brian Taylor

The `@monaco-editor/react` package brings in a loader that refers to a remote address. The Chrome Web Store flags that as remotely hosted code, which Manifest V3 doesn't allow. So sftools ships Monaco itself and drives it with its own React wrapper.

## Consequences

- Don't add `@monaco-editor/react` or `@monaco-editor/loader` back, even though they would replace the custom wrapper.
