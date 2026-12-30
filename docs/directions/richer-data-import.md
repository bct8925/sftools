# Data Import may match related records and save its setup

Noted: 2026-12-30, by Claude, accepted by Brian Taylor

After Data Import shipped, Brian listed what could come next on issue 125: upserts that match related records, saved mappings (perhaps one per object), and an import with no file that starts from a query.

- **Ready today:** each CSV column maps to one field name, and related records must be given as Salesforce IDs. Mappings live only while the tool is open. The import starts from a CSV file.
- **Cost later:** a mapping must be able to name a field on a related record, and the mapping screen must offer those fields. Saved mappings need a stored format, which is hard to change once users have saved some, so settle related records first. An import with no file needs a second way to supply rows.
- **Time to act when:** work starts on any one of the three, or on the guided import flow (issue 157).
