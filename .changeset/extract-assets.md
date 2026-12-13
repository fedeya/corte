---
"corte-video": patch
---

Move the Google Fonts catalog and downloader into a separate workspace package. Films keep using `GoogleFonts` and `Assets.font` as before. Loading a local face through the direct entry points skips the downloader, and the default Inter face loads without the catalog.

`Assets.FontFile.make` now supplies its marker automatically. Encoded faces are unchanged. Code inspecting the marker schema directly should read `Assets.FontFile.fields["~corte/Assets/FontFile"].schema.literal` in place of `.literal`.
