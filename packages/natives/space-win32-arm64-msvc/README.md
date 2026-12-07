# corte-space-win32-arm64-msvc

The native renderer behind `corte`'s 3D (`Space`) and shaders (`Pixels.shader`) on Windows on ARM64: it draws on the GPU with Direct3D 12 or Vulkan. You don't install it yourself: `corte` lists it as an optional dependency, and your package manager installs the one that fits the machine.

## Third-party code

The addon links code under these licenses, each available from its crate on crates.io:

- [wgpu](https://wgpu.rs) and [naga](https://github.com/gfx-rs/wgpu): MIT or Apache-2.0.
- [ttf-parser](https://github.com/harfbuzz/ttf-parser) and [lyon](https://github.com/nical/lyon), for 3D text: MIT or Apache-2.0.
- [napi-rs](https://napi.rs): MIT. [serde](https://serde.rs), [bytemuck](https://github.com/Lokathor/bytemuck)
  and [pollster](https://github.com/zesterer/pollster): MIT or Apache-2.0 (bytemuck also Zlib).

corte itself is MIT licensed.
