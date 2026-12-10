# corte-skia-linux-arm64-gnu

The native Skia addon behind `corte`'s Skia rasterizer on Linux on ARM64 with glibc 2.30 or later: it draws on the CPU or on the GPU with Vulkan. You don't install it yourself: `corte` lists it as an optional dependency, and your package manager installs the one that fits the machine.

It needs fontconfig and FreeType, which most systems have (`apt install libfontconfig1`).

## Third-party code

The addon links code under these licenses, each available from its crate on crates.io:

- [Skia](https://skia.org) and [skia-safe](https://github.com/rust-skia/rust-skia): BSD-3-Clause and MIT.
- [ash](https://github.com/ash-rs/ash) for Vulkan: MIT or Apache-2.0. [objc2](https://github.com/madsmtm/objc2)
  for Metal: MIT, with the framework bindings also available under Zlib or Apache-2.0.
- [usvg](https://github.com/linebender/resvg), which imports SVG artwork, and the crates it
  reads text with (fontdb, harfrust, skrifa): MIT or Apache-2.0.
- [yuvutils-rs](https://github.com/awxkee/yuvutils-rs), which converts frames for the encoder:
  BSD-3-Clause or Apache-2.0.
- [napi-rs](https://napi.rs): MIT. [image](https://github.com/image-rs/image): MIT or Apache-2.0.

corte itself is MIT licensed.
