# Run the Chrome extension's tests with Vitest, including browser tests

Decided: on or before 2026-02-08, by Brian Taylor

Unit, frontend and integration tests share one framework, so there is one API to learn and the tests build code the same way Vite does. Frontend tests drive a real browser with the Playwright library, but Vitest runs them.

## Options considered

- **Jest:** needs its own setup for TypeScript, ES modules and CSS Modules, which can drift from the real build.
- **Playwright Test for the browser, Vitest for units:** more mature browser tooling, but two frameworks and two sets of helpers.
- **Web Test Runner:** less mature, and doesn't share the Vite build.
