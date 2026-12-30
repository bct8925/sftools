# Style components with CSS Modules and CSS variables

Decided: on or before 2026-02-08, by Brian Taylor

Styles need to stay inside their component, support light and dark themes, and keep the extension small. CSS Modules do this at build time with no runtime cost, and Vite supports them already. Colors and spacing come from CSS variables in `src/style.css`.

## Options considered

- **styled-components or Emotion:** adds a runtime library and a theme wrapper that CSS variables make unnecessary.
- **Tailwind:** long class lists make the markup harder to read, and it doesn't fit the existing CSS variables.
- **Plain CSS:** class names would clash as the project grows.
- **vanilla-extract or Linaria:** no runtime cost, but more tooling for little gain over CSS Modules.
