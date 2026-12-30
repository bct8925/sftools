# Stream through an optional proxy on the user's computer

Decided: on or before 2026-02-08, by Brian Taylor

A Chrome extension can't make gRPC calls or hold long-lived connections, and Chrome blocks some calls to Salesforce. A small Node.js program, reached through Chrome native messaging, does these jobs. It also gives sftools a route to Salesforce in corporate browsers that block content scripts and site access (see [0012](0012-work-in-locked-down-browsers.md)). It is optional, so the tools that don't stream must work without it.

## Options considered

- **No proxy:** simpler, but there would be no streaming, which was seen as a key feature.
- **A relay server in the cloud:** nothing to install, but Salesforce tokens would pass through a third-party server, and someone has to host it.

## Consequences

- When the proxy is connected, Salesforce requests go through it, not only streaming. If it drops, they go back to the direct route.
- Chrome users who want streaming must install Node.js and the proxy.
- The VS Code extension runs the proxy's streaming code inside itself, so a change to that code affects both.
