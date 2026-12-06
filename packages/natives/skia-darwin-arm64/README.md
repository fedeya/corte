# corte-skia-darwin-arm64

The native Skia addon behind `corte`'s Skia rasterizer on macOS on Apple silicon: it draws on the CPU. You don't install it yourself: `corte` lists it as an optional dependency, and your package manager installs the one that fits the machine.

## Third-party code

The addon links code under these licenses, each available from its crate on crates.io:

- [Skia](https://skia.org) and [skia-safe](https://github.com/rust-skia/rust-skia): BSD-3-Clause and MIT.
- [fframes_skia_renderer](https://crates.io/crates/fframes_skia_renderer): MIT.
- [usvgr](https://crates.io/crates/usvgr): MPL-2.0. Its source is on crates.io.
- [napi-rs](https://napi.rs): MIT. [image](https://github.com/image-rs/image): MIT or Apache-2.0.

corte itself is MIT licensed.
