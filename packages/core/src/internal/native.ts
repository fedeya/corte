import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"

// corte's native modules ship together in a package per platform, such as
// corte-native-linux-x64-gnu. Platforms are named the way napi-rs names them, so Linux says which
// C library a build is for (gnu, musl) and Windows which toolchain (msvc). A native module registers
// itself once per process. Opening it again gives empty exports, so each module's first open,
// whatever came of it, is kept for the process.

/**
 * One of corte's native modules: `corte-skia` draws vectors and converts frames for the encoder,
 * `corte-space` draws 3D and shaders on the GPU.
 *
 * @category models
 */
export const Module = Schema.Literals(["corte-skia", "corte-space"])
export type Module = typeof Module.Type

/**
 * The module has no build for this platform, or corte was installed without its optional
 * dependencies.
 *
 * @category errors
 */
export class NativeNotInstalledError extends Schema.TaggedError<NativeNotInstalledError>()("NativeNotInstalledError", {
  module: Module,
  platform: Schema.String,
  cause: Schema.Defect(),
}) {}

/**
 * The module is installed and couldn't be opened.
 *
 * @category errors
 */
export class NativeLoadError extends Schema.TaggedError<NativeLoadError>()("NativeLoadError", {
  module: Module,
  platform: Schema.String,
  path: Schema.String,
  cause: Schema.Defect(),
}) {}

/**
 * A native module's exports, undecoded, and the file they came from.
 *
 * @category models
 */
export interface Opened {
  readonly exports: unknown
  readonly path: string
  /** The platform it was built for, as its package names it. */
  readonly platform: string
}

// A process report says which glibc runs the process, and says nothing on musl.
const Report = Schema.Struct({ header: Schema.Struct({ glibcVersionRuntime: Schema.optionalKey(Schema.String) }) })
const decodeReport = Schema.decodeUnknownOption(Report)

/** Whether this Linux runs on glibc rather than musl, as napi-rs tells them apart. */
const glibc = (): boolean =>
  Option.match(decodeReport(process.report.getReport()), {
    onNone: () => false,
    onSome: ({ header }) => header.glibcVersionRuntime !== undefined,
  })

/** This machine's platform as native packages name it: `darwin-arm64`, `linux-x64-gnu`, `win32-x64-msvc`. */
const platformName = (): string => {
  const { platform, arch } = process
  if (platform === "linux") return `linux-${arch}-${glibc() ? "gnu" : "musl"}`
  if (platform === "win32") return `win32-${arch}-msvc`
  return `${platform}-${arch}`
}

/**
 * The platform of this machine as native packages name it: `darwin-arm64`, `linux-x64-gnu`,
 * `win32-x64-msvc`.
 */
export const nativePlatform: Effect.Effect<string> = Effect.sync(platformName)

/** The npm package with both native modules for `platform`. */
export const nativePackageName = (platform: string): string => `corte-native-${platform}`

/** The path of a native module for this machine, without opening it. */
export const resolve = Effect.fnUntraced(function* (module: Module) {
  const platform = platformName()
  const href = yield* Effect.try({
    try: () => import.meta.resolve(`${nativePackageName(platform)}/${module.replace("-", "_")}.node`),
    catch: (cause) => new NativeNotInstalledError({ module, platform, cause }),
  })
  const path = yield* Path.Path
  const binary = yield* path
    .fromFileUrl(new URL(href))
    .pipe(Effect.mapError((cause) => new NativeLoadError({ module, platform, path: href, cause })))
  return { path: binary, platform }
})

/** What a native addon fills in as it loads. */
interface Loaded {
  exports: unknown
}

const load = Effect.fnUntraced(function* (module: Module) {
  const { path, platform } = yield* resolve(module)
  return yield* Effect.try({
    try: (): Opened => {
      const loaded: Loaded = { exports: {} }
      process.dlopen(loaded, path)
      return { exports: loaded.exports, path, platform }
    },
    catch: (cause) => new NativeLoadError({ module, platform, path, cause }),
  })
})

// Making the caches opens nothing: each module opens the first time something asks for it.
const opened: Record<Module, Effect.Effect<Opened, NativeNotInstalledError | NativeLoadError, Path.Path>> = {
  "corte-skia": Effect.runSync(Effect.cached(load("corte-skia"))),
  "corte-space": Effect.runSync(Effect.cached(load("corte-space"))),
}

/**
 * A native module, opened the first time it's asked for and the same every time after in a
 * process. Decode what you use of its exports at your own boundary.
 *
 * @category constructors
 */
export const open = (module: Module): Effect.Effect<Opened, NativeNotInstalledError | NativeLoadError, Path.Path> =>
  opened[module]
