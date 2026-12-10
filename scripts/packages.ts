// The packages npm has of corte: what the build, the publish and the release workflow agree on.

/** corte itself, published from dist/, where `bun run build` writes the manifest npm sees. */
export const corte = "packages/corte"

/** A native addon of corte's: a Rust library, shipped in a package per platform. */
export interface Addon {
  /** Its packages are corte-<name>-<platform>. */
  readonly name: "skia" | "space"
  /** The file its package ships, which corte opens. */
  readonly file: string
  /** The crate: its manifest, the workspace member to build if not the root, and its library. */
  readonly manifest: string
  readonly member?: string
  readonly library: string
  /** What the package is, for its manifest and README, with `{platform}` for where it runs. */
  readonly description: string
  /** How it draws, on each operating system: "it draws …". */
  readonly draws: Readonly<Record<Platform["os"], string>>
  /** What the machine needs for it to load or draw, where it needs something, for the README. */
  readonly needs: Readonly<Partial<Record<Platform["os"], string>>>
  /** The names its library exports, which the smoke test checks. */
  readonly exports: ReadonlyArray<string>
  /** The README's notice of the third-party code the library links. */
  readonly notice: string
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

export const addons: ReadonlyArray<Addon> = [
  {
    name: "skia",
    file: "corte_skia.node",
    manifest: "packages/skia/native/Cargo.toml",
    member: "video-skia-addon",
    library: "video_skia_addon",
    description:
      "The Skia rasterizer of corte, and its frame converter for the encoder, built for {platform}. Installed by corte when it fits.",
    draws: {
      darwin: "on the CPU or on the GPU with Metal",
      linux: "on the CPU or on the GPU with Vulkan",
      win32: "on the CPU or on the GPU with Vulkan",
    },
    needs: { linux: "fontconfig and FreeType, which most systems have (`apt install libfontconfig1`)" },
    exports: ["SkiaRasterizer", "openGpu", "rgbaToYuv420"],
    notice: `The addon links code under these licenses, each available from its crate on crates.io:

- [Skia](https://skia.org) and [skia-safe](https://github.com/rust-skia/rust-skia): BSD-3-Clause and MIT.
- [ash](https://github.com/ash-rs/ash) for Vulkan: MIT or Apache-2.0. [objc2](https://github.com/madsmtm/objc2)
  for Metal: MIT, with the framework bindings also available under Zlib or Apache-2.0.
- [usvg](https://github.com/linebender/resvg), which imports SVG artwork, and the crates it
  reads text with (fontdb, harfrust, skrifa): MIT or Apache-2.0.
- [yuvutils-rs](https://github.com/awxkee/yuvutils-rs), which converts frames for the encoder:
  BSD-3-Clause or Apache-2.0.
- [napi-rs](https://napi.rs): MIT. [image](https://github.com/image-rs/image): MIT or Apache-2.0.`,
  },
  {
    name: "space",
    file: "corte_space.node",
    manifest: "packages/space-native/Cargo.toml",
    library: "corte_space",
    description: "The GPU renderer behind corte's 3D, built for {platform}. Installed by corte when it fits.",
    draws: {
      darwin: "on the GPU with Metal",
      linux: "on the GPU with Vulkan",
      win32: "on the GPU with Direct3D 12 or Vulkan",
    },
    needs: { linux: "a Vulkan driver; without a GPU, Mesa's software one draws (`apt install mesa-vulkan-drivers`)" },
    exports: ["Renderer", "Shader", "textMesh"],
    notice: `The addon links code under these licenses, each available from its crate on crates.io:

- [wgpu](https://wgpu.rs) and [naga](https://github.com/gfx-rs/wgpu): MIT or Apache-2.0.
- [ttf-parser](https://github.com/harfbuzz/ttf-parser) and [lyon](https://github.com/nical/lyon), for 3D text: MIT or Apache-2.0.
- [napi-rs](https://napi.rs): MIT. [serde](https://serde.rs), [bytemuck](https://github.com/Lokathor/bytemuck)
  and [pollster](https://github.com/zesterer/pollster): MIT or Apache-2.0 (bytemuck also Zlib).`,
  },
]

// Linux builds run in an Ubuntu 20.04 container (see natives.yml), so they need glibc 2.30 or later.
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
    label: "Linux on x64 with glibc 2.30 or later",
  },
  {
    key: "linux-arm64-gnu",
    os: "linux",
    cpu: "arm64",
    libc: "glibc",
    target: "aarch64-unknown-linux-gnu",
    runner: "ubuntu-26.04-arm",
    label: "Linux on ARM64 with glibc 2.30 or later",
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

/** The package of `addon` for `platform`. */
export const nativeName = (addon: Addon, platform: Platform) => `corte-${addon.name}-${platform.key}`

/** Where that package lives in the repo. */
export const nativeDirectory = (addon: Addon, platform: Platform) => `packages/natives/${addon.name}-${platform.key}`

/** Every native package, platform by platform. */
export const natives = platforms.flatMap((platform) =>
  addons.map((addon) => ({
    addon,
    platform,
    name: nativeName(addon, platform),
    directory: nativeDirectory(addon, platform),
  })),
)
