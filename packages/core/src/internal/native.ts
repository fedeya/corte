import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import * as Schema from "effect/Schema"

// The platform corte's native addons are built for, as their packages name it: corte-space-<platform>
// and corte-skia-<platform>, which corte lists as optional dependencies so a package manager installs
// only the one that fits. Named the way napi-rs names platforms, so Linux says which C library a
// build is for (gnu, musl) and Windows which toolchain (msvc).

// A process report says which glibc runs the process, and says nothing on musl.
const Report = Schema.Struct({ header: Schema.Struct({ glibcVersionRuntime: Schema.optionalKey(Schema.String) }) })
const decodeReport = Schema.decodeUnknownOption(Report)

/** Whether this Linux runs on glibc rather than musl, as napi-rs tells them apart. */
const glibc = (): boolean =>
  Option.match(decodeReport(process.report.getReport()), {
    onNone: () => false,
    onSome: ({ header }) => header.glibcVersionRuntime !== undefined,
  })

/**
 * The platform of this machine as native packages name it: `darwin-arm64`, `linux-x64-gnu`,
 * `win32-x64-msvc`.
 */
export const nativePlatform: Effect.Effect<string> = Effect.sync(() => {
  const { platform, arch } = process
  if (platform === "linux") return `linux-${arch}-${glibc() ? "gnu" : "musl"}`
  if (platform === "win32") return `win32-${arch}-msvc`
  return `${platform}-${arch}`
})
