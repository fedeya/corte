# corte-native-linux-arm64-gnu

This package contains corte's native renderers for Linux on ARM64 with glibc 2.28 or later. `corte-video` lists it as an optional dependency, and your package manager installs the one that fits the machine.

Its addon is `corte_native.node`.

- The Skia rasterizer and frame converter for the encoder. It draws on the CPU or on the GPU with Vulkan. It needs fontconfig, which most systems have (`apt install libfontconfig1`).
- The renderer for 3D (`Space`). It draws on the GPU with Vulkan. It needs a Vulkan driver; without a GPU, Mesa's software one draws (`apt install mesa-vulkan-drivers`).

## Third-party code

The addon links code under these licenses, each available from its crate on crates.io:

- [Skia](https://skia.org) and [skia-safe](https://github.com/rust-skia/rust-skia): BSD-3-Clause and MIT.
- [ash](https://github.com/ash-rs/ash) for Vulkan: MIT or Apache-2.0. [objc2](https://github.com/madsmtm/objc2)
  for Metal: MIT, with the framework bindings also available under Zlib or Apache-2.0.
- [usvg](https://github.com/linebender/resvg), which imports SVG artwork, and the crates it
  reads text with (fontdb, harfrust, skrifa): MIT or Apache-2.0.
- [yuvutils-rs](https://github.com/awxkee/yuvutils-rs), which converts frames for the encoder:
  BSD-3-Clause or Apache-2.0.
- [iCurve](https://github.com/iShape-Rust/iCurve) for region operations: MIT.
- [kurbo](https://github.com/linebender/kurbo) and [svgtypes](https://github.com/linebender/svgtypes)
  for Bézier curves and SVG path data: MIT or Apache-2.0.
- [velato](https://github.com/linebender/velato), which reads Lottie animations, with
  [peniko](https://github.com/linebender/peniko) and [color](https://github.com/linebender/color):
  MIT or Apache-2.0.
- [image](https://github.com/image-rs/image): MIT or Apache-2.0.
- [wgpu](https://wgpu.rs) and [naga](https://github.com/gfx-rs/wgpu): MIT or Apache-2.0.
- [ttf-parser](https://github.com/harfbuzz/ttf-parser) and [lyon](https://github.com/nical/lyon), for 3D text: MIT or Apache-2.0.
- [serde](https://serde.rs), [bytemuck](https://github.com/Lokathor/bytemuck)
  and [pollster](https://github.com/zesterer/pollster): MIT or Apache-2.0 (bytemuck also Zlib).
- [napi-rs](https://napi.rs): MIT.

corte itself is MIT licensed.
