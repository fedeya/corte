# corte-skia-darwin-arm64

The native Skia addon behind `corte`'s Skia rasterizer on macOS ARM64. You don't install it
yourself: `corte` lists it as an optional dependency.

## Third-party code

The addon links code under these licenses, each available from its crate on crates.io:

- [Skia](https://skia.org) and [skia-safe](https://github.com/rust-skia/rust-skia): BSD-3-Clause and MIT.
- [usvg](https://github.com/linebender/resvg), which reads each frame's SVG, and the crates it
  reads text with (fontdb, harfrust, skrifa): MIT or Apache-2.0.
- [napi-rs](https://napi.rs): MIT. [image](https://github.com/image-rs/image): MIT or Apache-2.0.

corte itself is MIT licensed.
