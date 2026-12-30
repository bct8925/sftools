# Use Monaco as the code editor

Decided: on or before 2026-02-08, by Brian Taylor

sftools needs one editor for SOQL, Apex, JSON and large debug logs. Monaco was picked because its completion API can support SOQL autocomplete, it marks Apex compile errors in place, and Salesforce developers already know it from VS Code. The cost is about 2 MB of bundle size.

## Options considered

- **CodeMirror 6:** much smaller, but its completion API was judged weaker, so SOQL autocomplete would need more custom code.
- **Ace:** smaller, but its completion was too limited for SOQL.
- **A text area with highlighting:** no autocomplete or error markers.
