# Mozilla Readability 0.6.0 (vendored, unmodified upstream source)

Official source tag: https://github.com/mozilla/readability/tree/0.6.0

Only the two standalone files required by the server-side fallback are included:

- `Readability.cjs` — upstream Readability.js, Git blob ad32a65c6b094139204ee8af9ae0d2c3a2d72da9, Apache-2.0.
- `JSDOMParser.cjs` — upstream JSDOMParser.js, Git blob 4d7fccc7d00f712c746eb0b1b9654fca45d8681e, MPL-2.0.

Original notices and full license texts are included. The .d.cts declarations are local integration types. The upstream lightweight parser is not a browser and expects well-formed markup; only the application's bounded, allowlisted, parse5-derived XML-compatible serialization is passed to it, never the raw fetched HTML. The resulting HTML is used only for text verification; it is never rendered.

This pinned source approach was chosen because npm registry DNS was unavailable in the implementation environment; do not replace these files with unverified code. Review upstream releases/security fixes and rerun the URL quality suite when updating.
