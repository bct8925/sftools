# Users may make their own themes

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

The first idea was to add more built-in themes. Brian changed it to letting users create and save their own by choosing values for the CSS variables (issue 115).

- **Ready today:** components take their colors from CSS variables in `src/style.css`, and the VS Code version already swaps in a third set. But `src/lib/theme.ts` only allows light, dark or system, and Monaco only has a light and a dark theme.
- **Cost later:** store the user's themes, let the theme setting name one of them, and have each say whether it is light or dark so Monaco can follow. Any color written straight into a component won't change. A CSS variable's name becomes something users depend on, so renaming one would break saved themes.
- **Time to act when:** work starts on issue 115, or a third built-in theme is asked for.
