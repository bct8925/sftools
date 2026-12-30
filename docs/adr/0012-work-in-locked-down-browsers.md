# Work in corporate browsers that block content scripts and site access

Decided: date not recorded, by Brian Taylor

Some companies block extensions from running code in web pages (content scripts) and from being given access to sites (host permissions). sftools has to work there. Many choices follow from this, including the native messaging proxy, so there must always be a way to sign in and call Salesforce that needs neither one.

## Options considered

- **Content scripts to get around CORS:** tried twice, in January and March 2026, and never merged, because these companies block them. They also only run in an open web page, so the side panel alone wouldn't be enough: the user would need a Salesforce tab open too.

## Consequences

- Site access can be offered, but never required. Legacy sessions and the proxy cover users who can't grant it.
- A new feature that needs a content script or a host permission needs another route for these users.
