// The packages npm has of corte: what the build, the publish and the release workflow agree on.

import { nativeDirectory, nativeFilename, nativePackageName } from "../packages/runtime/src/native.ts"

/** corte itself, published from dist/, where `bun run build` writes the manifest npm sees. */
export const corte = "packages/corte"

/** A renderer in the native addon, as the platform package describes it. */
interface Renderer {
  readonly description: string
  /** How it draws, on each operating system: "it draws …". */
  readonly draws: Readonly<Record<Platform["os"], string>>
  /** What the machine needs for it to load or draw, where it needs something, for the README. */
  readonly needs: Readonly<Partial<Record<Platform["os"], string>>>
  /** The README's notice of the third-party code the library links. */
  readonly notice: string
}

export const addon = {
  file: nativeFilename,
  crate: "corte-native",
  library: "corte_native",
  exports: [
    "SkiaRasterizer",
    "SkiaText",
    "openGpu",
    "prepareSvg",
    "countSvgPaths",
    "rgbaToYuv420",
    "Renderer",
    "textMesh",
    "checkSksl",
    "applySkslFilter",
    "drawSkslSource",
    "PathRegion",
  ],
}

/** A platform corte's addons are built for: npm's names for it, Rust's, and the runner that builds it. */
export interface Platform {
  /** The suffix of its packages' names, as napi-rs names platforms and corte's loaders ask for. */
  readonly key: string
  /** npm's `os` and `cpu`, and `libc` on Linux, which install a package only where it runs. */
  readonly os: "darwin" | "linux" | "win32"
  readonly cpu: "arm64" | "x64"
  readonly libc?: "glibc"
  /** Rust's target triple. */
  readonly target: string
  /** The GitHub-hosted runner that builds it. */
  readonly runner: string
  /** What the README says it runs on. */
  readonly label: string
}

export const renderers: ReadonlyArray<Renderer> = [
  {
    description: "The Skia rasterizer and frame converter for the encoder",
    draws: {
      darwin: "on the CPU or on the GPU with Metal",
      linux: "on the CPU or on the GPU with Vulkan",
      win32: "on the CPU or on the GPU with Vulkan",
    },
    needs: { linux: "fontconfig, which most systems have (`apt install libfontconfig1`)" },
    notice: `- [Skia](https://skia.org) and [skia-safe](https://github.com/rust-skia/rust-skia): BSD-3-Clause and MIT.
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
- [image](https://github.com/image-rs/image): MIT or Apache-2.0.`,
  },
  {
    description: "The renderer for 3D (`Space`)",
    draws: {
      darwin: "on the GPU with Metal",
      linux: "on the GPU with Vulkan",
      win32: "on the GPU with Direct3D 12 or Vulkan",
    },
    needs: { linux: "a Vulkan driver; without a GPU, Mesa's software one draws (`apt install mesa-vulkan-drivers`)" },
    notice: `- [wgpu](https://wgpu.rs) and [naga](https://github.com/gfx-rs/wgpu): MIT or Apache-2.0.
- [ttf-parser](https://github.com/harfbuzz/ttf-parser) and [lyon](https://github.com/nical/lyon), for 3D text: MIT or Apache-2.0.
- [serde](https://serde.rs), [bytemuck](https://github.com/Lokathor/bytemuck)
  and [pollster](https://github.com/zesterer/pollster): MIT or Apache-2.0 (bytemuck also Zlib).`,
  },
]

// Linux builds run in a manylinux_2_28 container (see natives.yml), so they need glibc 2.28 or later.
// darwin-x64 is cross-built on Apple silicon: Intel runners are on their way out. The macOS a
// runner has doesn't limit where the addons run: Rust targets macOS 11 on ARM and 10.12 on Intel.
export const platforms: ReadonlyArray<Platform> = [
  {
    key: "darwin-arm64",
    os: "darwin",
    cpu: "arm64",
    target: "aarch64-apple-darwin",
    runner: "macos-26",
    label: "macOS on Apple silicon",
  },
  {
    key: "darwin-x64",
    os: "darwin",
    cpu: "x64",
    target: "x86_64-apple-darwin",
    runner: "macos-26",
    label: "macOS on Intel",
  },
  {
    key: "linux-x64-gnu",
    os: "linux",
    cpu: "x64",
    libc: "glibc",
    target: "x86_64-unknown-linux-gnu",
    runner: "ubuntu-26.04",
    label: "Linux on x64 with glibc 2.28 or later",
  },
  {
    key: "linux-arm64-gnu",
    os: "linux",
    cpu: "arm64",
    libc: "glibc",
    target: "aarch64-unknown-linux-gnu",
    runner: "ubuntu-26.04-arm",
    label: "Linux on ARM64 with glibc 2.28 or later",
  },
  {
    key: "win32-x64-msvc",
    os: "win32",
    cpu: "x64",
    target: "x86_64-pc-windows-msvc",
    runner: "windows-2025",
    label: "Windows on x64",
  },
  {
    key: "win32-arm64-msvc",
    os: "win32",
    cpu: "arm64",
    target: "aarch64-pc-windows-msvc",
    runner: "windows-11-arm",
    label: "Windows on ARM64",
  },
]

/** Every native package, platform by platform. */
export const natives = platforms.map((platform) => ({
  platform,
  name: nativePackageName(platform.key),
  directory: nativeDirectory(platform.key),
}))
