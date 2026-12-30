# sftools may outgrow eight tools

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

There are open issues for org limits, Apex tests, code coverage, deployments, async jobs and more, and a Jobs tool was started on the `jobs` branch.

- **Ready today:** the home screen and shortcuts are both built from one list, `FEATURES` in `src/react/TabNavigation.tsx`, so adding a tool is cheap. The shortcuts have no room left: tools use Alt+1 to Alt+8, and Settings has Alt+9.
- **Cost later:** a ninth tool would take Alt+9 from Settings unless the list is cut at eight, as the `jobs` branch does. After that, new tools have no shortcut. A command palette (issue 135) would remove the limit.
- **Time to act when:** the ninth tool is about to be merged.
