import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, Equal, FileSystem, Path, Schema, Stdio } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { nativePlatform } from "../packages/core/src/internal/native.ts"
import {
  type Addon,
  addons,
  corte,
  nativeDirectory,
  nativeName,
  natives,
  type Platform,
  platforms,
} from "./packages.ts"

// corte's native addons, a package per platform, all from the table in packages.ts.
//   bun scripts/natives.ts sync [--check]   writes each platform's packages, and what lists them
//                                           (corte, core, skia, the changesets' fixed group);
//                                           --check only says what is out of step, and fails
//   bun scripts/natives.ts build [skia|space] [--platform <key>]
//                                           builds the addons, for this machine or for <key>, into
//                                           their packages (bun run build:skia, build:space)
//   bun scripts/natives.ts smoke [--platform <key>]
//                                           opens each built addon and checks what it exports
//   bun scripts/natives.ts matrix           the release workflow's build matrices, for $GITHUB_OUTPUT

class NativesError extends Schema.TaggedError<NativesError>()("NativesError", { message: Schema.String }) {}

const Json = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
const Corte = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    version: Schema.String,
    homepage: Schema.String,
    bugs: Schema.Struct({ url: Schema.String }),
    repository: Schema.Struct({ type: Schema.String, url: Schema.String }),
  }),
)

const root = (path: Path.Path) => path.resolve(import.meta.dirname, "..")

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

// ─── sync ──────────────────────────────────────────────────────────────────────────────────────

const manifestOf = (addon: Addon, platform: Platform, directory: string, corteManifest: typeof Corte.Type) => ({
  name: nativeName(addon, platform),
  version: corteManifest.version,
  description: addon.description.replace("{platform}", platform.label),
  // Sorted, as the formatter sorts them.
  keywords: ["corte", addon.name, platform.os, platform.cpu].sort(),
  homepage: corteManifest.homepage,
  bugs: corteManifest.bugs,
  // npm's trusted publishing checks that a release from CI comes from this repository.
  repository: { type: corteManifest.repository.type, url: corteManifest.repository.url, directory },
  license: "MIT",
  files: [addon.file, "LICENSE", "README.md"],
  os: [platform.os],
  cpu: [platform.cpu],
  ...(platform.libc === undefined ? {} : { libc: [platform.libc] }),
  exports: { [`./${addon.file}`]: `./${addon.file}`, "./package.json": "./package.json" },
  // Yarn's Plug'n'Play keeps packages zipped, and a native addon can only be opened from a file.
  preferUnplugged: true,
})

const readmeOf = (addon: Addon, platform: Platform) => {
  const what =
    addon.name === "skia"
      ? `The native Skia addon behind \`corte\`'s Skia rasterizer on ${platform.label}`
      : `The native renderer behind \`corte\`'s 3D (\`Space\`) and shaders (\`Pixels.shader\`) on ${platform.label}`
  const needs = addon.needs[platform.os]
  return `# ${nativeName(addon, platform)}

${what}: it draws ${addon.draws[platform.os]}. You don't install it yourself: \`corte\` lists it as an optional dependency, and your package manager installs the one that fits the machine.
${needs === undefined ? "" : `\nIt needs ${needs}.\n`}
## Third-party code

${addon.notice}

corte itself is MIT licensed.
`
}

const isNative = (name: string) => /^corte-(skia|space)-/.test(name)

const DependencyMap = Schema.Record(Schema.String, Schema.String)
type DependencyMap = typeof DependencyMap.Type

/** A workspace package's manifest: its dependency maps, and whatever else it says, kept as it is. */
const Manifest = Schema.fromJsonString(
  Schema.StructWithRest(
    Schema.Struct({
      dependencies: Schema.optionalKey(DependencyMap),
      optionalDependencies: Schema.optionalKey(DependencyMap),
      peerDependencies: Schema.optionalKey(DependencyMap),
    }),
    [Schema.Record(Schema.String, Schema.Unknown)],
  ),
)
type Manifest = typeof Manifest.Type

/** A dependency map without native packages, or nothing where nothing is left. */
const withoutNatives = (map: DependencyMap | undefined) => {
  const kept = Object.entries(map ?? {}).filter(([name]) => !isNative(name))
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/**
 * `manifest` listing the native packages of `names`, at `workspace:*`, as optional dependencies,
 * and no other native package anywhere.
 */
const listing = (manifest: Manifest, names: ReadonlyArray<string>) => {
  const { dependencies, optionalDependencies, peerDependencies, ...rest } = manifest
  const kept = { dependencies: withoutNatives(dependencies), peerDependencies: withoutNatives(peerDependencies) }
  return {
    ...rest,
    ...Object.fromEntries(Object.entries(kept).filter(([, map]) => map !== undefined)),
    optionalDependencies: {
      ...withoutNatives(optionalDependencies),
      ...Object.fromEntries(names.map((name) => [name, "workspace:*"])),
    },
  }
}

const sync = Effect.fn("Natives.sync")(function* (check: boolean) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const base = root(path)
  const at = (file: string) => path.join(base, file)
  // corte's name, as npm has it, its version, which the native packages share, and its links.
  const corteManifest = yield* Schema.decodeEffect(Corte)(yield* fs.readFileString(at(`${corte}/package.json`)))
  const corteName = corteManifest.name
  const license = yield* fs.readFileString(at("LICENSE"))

  // Every file as it should be.
  const wanted = new Map<string, string>()
  for (const { addon, platform, directory } of natives) {
    wanted.set(`${directory}/package.json`, json(manifestOf(addon, platform, directory, corteManifest)))
    wanted.set(`${directory}/README.md`, readmeOf(addon, platform))
    wanted.set(`${directory}/LICENSE`, license)
  }
  const named = (name: Addon["name"]) => natives.filter(({ addon }) => addon.name === name).map(({ name }) => name)
  const lists = [
    { file: `${corte}/package.json`, names: natives.map(({ name }) => name) },
    // core opens both: Space draws 3D, and Skia's addon converts frames for the encoder.
    { file: "packages/core/package.json", names: natives.map(({ name }) => name) },
    { file: "packages/skia/package.json", names: named("skia") },
  ]
  for (const { file, names } of lists) {
    const manifest = yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString(at(file)))
    wanted.set(file, json(listing(manifest, names)))
  }
  const changesets = yield* Schema.decodeEffect(Json)(yield* fs.readFileString(at(".changeset/config.json")))
  wanted.set(
    ".changeset/config.json",
    json({ ...changesets, fixed: [[corteName, ...natives.map(({ name }) => name)]] }),
  )

  // JSON is compared as data, whatever the order of its keys: the formatter decides its layout.
  const same = (file: string, current: string, next: string) =>
    file.endsWith(".json")
      ? Effect.map(Effect.all([Schema.decodeEffect(Json)(current), Schema.decodeEffect(Json)(next)]), ([a, b]) =>
          Equal.equals(a, b),
        ).pipe(Effect.orElseSucceed(() => false))
      : Effect.succeed(current === next)
  const stale: Array<string> = []
  for (const [file, next] of wanted) {
    const exists = yield* fs.exists(at(file))
    if (exists && (yield* same(file, yield* fs.readFileString(at(file)), next))) continue
    stale.push(file)
    if (check) continue
    yield* fs.makeDirectory(path.dirname(at(file)), { recursive: true })
    yield* fs.writeFileString(at(file), next)
  }
  // Packages of platforms the table no longer has.
  const kept = new Set(natives.map(({ directory }) => path.basename(directory)))
  const present = (yield* fs.exists(at("packages/natives"))) ? yield* fs.readDirectory(at("packages/natives")) : []
  const gone = present.flatMap((entry) => (kept.has(entry) ? [] : [`packages/natives/${entry}`]))

  if (check) {
    if (stale.length === 0 && gone.length === 0) return yield* Console.log(`${natives.length} native packages in step`)
    for (const file of stale) yield* Console.error(`out of step: ${file}`)
    for (const directory of gone) yield* Console.error(`not in scripts/packages.ts: ${directory}`)
    return yield* new NativesError({ message: "the native packages are out of step: bun scripts/natives.ts sync" })
  }
  for (const directory of gone) yield* fs.remove(at(directory), { recursive: true })
  const formatted = stale.flatMap((file) => (file.endsWith(".json") ? [at(file)] : []))
  if (formatted.length > 0) {
    yield* spawner.exitCode(ChildProcess.make("bun", ["x", "oxfmt", ...formatted], { cwd: base, stdout: "ignore" }))
  }
  yield* Console.log(
    `${stale.length} files written${gone.length > 0 ? `, ${gone.length} packages removed` : ""}; run bun install`,
  )
})

// ─── build ─────────────────────────────────────────────────────────────────────────────────────

const platformOf = (key: string | undefined) =>
  Effect.gen(function* () {
    const wanted = key ?? (yield* nativePlatform)
    const platform = platforms.find((candidate) => candidate.key === wanted)
    if (platform === undefined) {
      return yield* new NativesError({
        message: `corte builds no addons for ${wanted}: ${platforms.map(({ key }) => key).join(", ")}`,
      })
    }
    return platform
  })

/** The file the linker writes for a library, as each operating system names it. */
const libraryFile = (addon: Addon, platform: Platform) =>
  platform.os === "darwin"
    ? `lib${addon.library}.dylib`
    : platform.os === "linux"
      ? `lib${addon.library}.so`
      : `${addon.library}.dll`

const run = Effect.fn("Natives.run")(function* (command: string, args: ReadonlyArray<string>, cwd: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const status = yield* spawner.exitCode(
    ChildProcess.make(command, args, { cwd, stdout: "inherit", stderr: "inherit" }),
  )
  if (status !== 0) return yield* new NativesError({ message: `${command} ${args.join(" ")} exited with ${status}` })
})

const build = Effect.fn("Natives.build")(function* (addon: Addon, platform: Platform) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const base = root(path)
  const manifest = path.join(base, addon.manifest)
  yield* Console.log(`Building ${nativeName(addon, platform)} (${platform.target})`)
  // Rust's standard library for the target: there already when it's the machine's own.
  yield* run("rustup", ["target", "add", platform.target], base)
  yield* run(
    "cargo",
    [
      "build",
      "--release",
      "--locked",
      "--manifest-path",
      manifest,
      ...(addon.member === undefined ? [] : ["-p", addon.member]),
      "--target",
      platform.target,
    ],
    base,
  )
  const built = path.join(path.dirname(manifest), "target", platform.target, "release", libraryFile(addon, platform))
  const shipped = path.join(base, nativeDirectory(addon, platform), addon.file)
  yield* fs.copyFile(built, shipped)
  // A macOS library names itself by the path it was linked at; the package's file is its name now,
  // and the copy needs signing again.
  if (platform.os === "darwin") {
    yield* run("install_name_tool", ["-id", addon.file, shipped], base)
    yield* run("codesign", ["--force", "--sign", "-", shipped], base)
  }
  yield* Console.log(`Wrote ${path.relative(base, shipped)}`)
})

// ─── smoke ─────────────────────────────────────────────────────────────────────────────────────

/** What a native addon fills in as it loads. */
interface NativeModule {
  exports: unknown
}

const Exports = Schema.Record(Schema.String, Schema.Unknown)

const smoke = Effect.fn("Natives.smoke")(function* (addon: Addon, platform: Platform) {
  const path = yield* Path.Path
  // A cross build, such as darwin-x64 on Apple silicon, opens only on its own platform.
  if (platform.key !== (yield* nativePlatform)) {
    return yield* Console.log(`${nativeName(addon, platform)}: not this machine's platform, not opened`)
  }
  const file = path.join(root(path), nativeDirectory(addon, platform), addon.file)
  const opened = yield* Effect.try({
    try: (): NativeModule => {
      const module: NativeModule = { exports: {} }
      process.dlopen(module, file)
      return module
    },
    catch: (cause) => new NativesError({ message: `${nativeName(addon, platform)} doesn't open: ${String(cause)}` }),
  })
  const names = Object.keys(yield* Schema.decodeUnknownEffect(Exports)(opened.exports))
  const missing = addon.exports.filter((name) => !names.includes(name))
  if (missing.length > 0) {
    return yield* new NativesError({ message: `${nativeName(addon, platform)} doesn't export ${missing.join(", ")}` })
  }
  yield* Console.log(`${nativeName(addon, platform)} opens and exports ${addon.exports.join(", ")}`)
})

// ─── matrix ────────────────────────────────────────────────────────────────────────────────────

// Linux builds run in a container of their own (glibc 2.30), so they are a job of their own.
const matrix = Effect.gen(function* () {
  const entry = ({ key, target, runner }: Platform) => ({ key, target, runner })
  yield* Console.log(`linux=${JSON.stringify(platforms.filter(({ os }) => os === "linux").map(entry))}`)
  yield* Console.log(`hosted=${JSON.stringify(platforms.filter(({ os }) => os !== "linux").map(entry))}`)
})

// ─── main ──────────────────────────────────────────────────────────────────────────────────────

const program = Effect.gen(function* () {
  const args = yield* (yield* Stdio.Stdio).args
  const option = (flag: string) => {
    const index = args.indexOf(flag)
    return index === -1 ? undefined : args[index + 1]
  }
  const [command, ...rest] = args.filter((arg, index) => !arg.startsWith("--") && args[index - 1] !== "--platform")
  const unknown = rest.filter((name) => !addons.some((addon) => addon.name === name))
  if (unknown.length > 0) {
    return yield* new NativesError({
      message: `no addon named ${unknown.join(", ")}: ${addons.map(({ name }) => name).join(", ")}`,
    })
  }
  const chosen = rest.length === 0 ? addons : addons.filter((addon) => rest.includes(addon.name))
  switch (command) {
    case "sync":
      return yield* sync(args.includes("--check"))
    case "build": {
      const platform = yield* platformOf(option("--platform"))
      return yield* Effect.forEach(chosen, (addon) => build(addon, platform), { discard: true })
    }
    case "smoke": {
      const platform = yield* platformOf(option("--platform"))
      return yield* Effect.forEach(chosen, (addon) => smoke(addon, platform), { discard: true })
    }
    case "matrix":
      return yield* matrix
    default:
      return yield* new NativesError({ message: "usage: bun scripts/natives.ts sync|build|smoke|matrix" })
  }
})

BunRuntime.runMain(program.pipe(Effect.provide(BunServices.layer)))
