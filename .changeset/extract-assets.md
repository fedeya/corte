---
"corte-video": patch
---

Move the Google Fonts catalog and downloader into a separate workspace package. Films keep using `GoogleFonts` and `Assets.font` as before. Loading a local face through the direct entry points skips the downloader, and the default Inter face loads without the catalog.

When the default font is unavailable, `corte check` reports the same cause as rendering. Font references and their serialized form stay unchanged.
