import { fileURLToPath } from "node:url"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

// The addon registers its exports once per process. All native features share that first open.
export const nativeFilename = "corte_native.node"

/**
 * The module has no build for this platform, or corte was installed without its optional
 * dependencies.
 *
 * @category errors
 */
export class NativeNotInstalledError extends Schema.TaggedError<NativeNotInstalledError>()("NativeNotInstalledError", {
  platform: Schema.String,
  cause: Schema.Defect(),
}) {}

/**
 * The module is installed and couldn't be opened.
 *
 * @category errors
 */
export class NativeLoadError extends Schema.TaggedError<NativeLoadError>()("NativeLoadError", {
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

/** The npm package with the native addon for `platform`. */
export const nativePackageName = (platform: string): string => `corte-native-${platform}`

/** The path of a native module for this machine, without opening it. */
export const resolve = Effect.gen(function* () {
  const platform = platformName()
  const href = yield* Effect.try({
    try: () => import.meta.resolve(`${nativePackageName(platform)}/${nativeFilename}`),
    catch: (cause) => new NativeNotInstalledError({ platform, cause }),
  })
  // The Node addon also serves synchronous geometry in frame views. Use Node's path conversion
  // here so that those calls share the same process-wide loader on Windows as well as POSIX.
  const binary = yield* Effect.try({
    try: () => fileURLToPath(href),
    catch: (cause) => new NativeLoadError({ platform, path: href, cause }),
  })
  return { path: binary, platform }
})

/** What a native addon fills in as it loads. */
interface Loaded {
  exports: unknown
}

const load = Effect.gen(function* () {
  const { path, platform } = yield* resolve
  return yield* Effect.try({
    try: (): Opened => {
      const loaded: Loaded = { exports: {} }
      process.dlopen(loaded, path)
      return { exports: loaded.exports, path, platform }
    },
    catch: (cause) => new NativeLoadError({ platform, path, cause }),
  })
})

/**
 * The native addon, opened the first time it's asked for and shared by all features in the process.
 *
 * @category constructors
 */
export const open = Effect.runSync(Effect.cached(load))
