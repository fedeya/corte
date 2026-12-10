---
"corte-video": patch
---

Remove remaining `resvg`/SVG-bridge leftovers: parse imported SVGs once directly into Skia pictures (`Assets.VectorImage` now carries `missingFonts` directly and drops `Assets.Drawing`), return decoded straight-RGBA `VideoFrame`s from `Assets.DecodedVideo.frameAt` without JPEG/PNG re-encoding, average motion blur exposures natively inside Skia, and drop `@resvg/resvg-js`.
