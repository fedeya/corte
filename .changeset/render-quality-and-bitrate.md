---
"corte-video": patch
---

Add video quality (`crf` / `--crf`) and bitrate cap (`maxBitrate` / `--max-bitrate`) options to `Movie.render`, `Movie.write`, and `corte render` for MP4 and WebM output, with a discriminated `Movie.EncodingOptions` union that forbids `crf` with `h264_videotoolbox` at compile time and structured `UnsupportedEncodingOptionError` / `CrfOutOfRangeError` errors in `Movie.EncoderError`. Report written file `bytes` and `bitrateKbps` on `Movie.Written`, plus `bytes`, `bitrateKbps`, and `videoBitrateKbps` in `corte render --json` and its summary line. Incremental renders key cached segments by their quality and bitrate cap so changing either re-encodes.
