import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import ts from "typescript"
import * as Corte from "corte-video"
import { services } from "./support.ts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    exports: Schema.Record(Schema.String, Schema.String),
    dependencies: Schema.Record(Schema.String, Schema.String),
    peerDependenciesMeta: Schema.optionalKey(Schema.Record(Schema.String, Schema.Struct({ optional: Schema.Boolean }))),
  }),
)

const manifest = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.resolve(import.meta.dirname, "../packages", folder, "package.json")
  return yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString(file))
})

// Bun can resolve a sibling workspace through the root, even without a declared dependency.
// Check the actual imports, including type imports, re-exports and literal dynamic imports.
it.effect("keeps Core independent and lets Kit use only Core modules a film can import", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const packages = path.resolve(import.meta.dirname, "../packages")
    const core = yield* manifest("core")
    const kit = yield* manifest("kit")
    const published = yield* manifest("corte")
    const publicCore = new Set(
      Object.keys(core.exports)
        .filter((key) => key !== "." && Object.hasOwn(published.exports, key))
        .map((key) => core.name + key.slice(1)),
    )
    expect(core.dependencies).not.toHaveProperty(kit.name)
    expect(kit.dependencies[core.name]).toBe("workspace:*")
    const violations: Array<string> = []
    for (const folder of ["core", "kit"]) {
      const src = path.join(packages, folder, "src")
      for (const file of yield* fs.readDirectory(src, { recursive: true })) {
        if (!file.endsWith(".ts")) continue
        const source = yield* fs.readFileString(path.join(src, file))
        for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
          if (fileName.startsWith(".") || path.isAbsolute(fileName)) {
            if (path.resolve(src, path.dirname(file), fileName).startsWith(src + path.sep)) continue
          } else if (fileName.startsWith("@corte/")) {
            if (folder === "kit" && publicCore.has(fileName)) continue
          } else if (fileName !== published.name && !fileName.startsWith(published.name + "/")) {
            continue
          }
          violations.push(`${folder}/src/${file} imports ${fileName}`)
        }
      }
    }
    expect(violations).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("gives every published module one owner, one direct import and a link to its implementation", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const guide = yield* fs.readFileString(path.resolve(import.meta.dirname, "../PACKAGES.md"))
    const published = yield* manifest("corte")
    const modules = Object.keys(Corte).sort()
    expect(Object.keys(published.exports).sort()).toEqual([".", ...modules.map((name) => "./" + name)])
    const owners: Array<string> = []
    for (const folder of ["core", "kit", "skia"]) {
      const owner = yield* manifest(folder)
      for (const [key, source] of Object.entries(owner.exports)) {
        if (key.startsWith("./internal/") || (key === "." && folder !== "skia")) continue
        const name = key === "." ? "Skia" : key.slice(2)
        owners.push(name)
        expect(guide).toContain(`[${name}](packages/${folder}/${source.slice(2)})`)
      }
    }
    expect(owners.sort()).toEqual(modules)
  }).pipe(Effect.provide(services)),
)

// Vitest and the shared fixtures have already imported the root. Ask a fresh Bun process
// which modules it actually evaluated, including dependencies reached through other modules.
const loaded = Effect.fnUntraced(function* (entries: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const script = `
    for (const entry of process.argv.slice(1)) await import(entry)
    console.log(JSON.stringify(Object.keys(require.cache)))
  `
  const output = yield* spawner.string(ChildProcess.make("bun", ["-e", script, ...entries]))
  const paths = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(output)
  return paths.map((file) => file.replaceAll("\\", "/"))
})

it.effect("imports filmmaking primitives without bringing in providers, rigging or Kit", () =>
  Effect.gen(function* () {
    const core = yield* manifest("core")
    const published = yield* manifest("corte")
    const extensions = ["ElevenLabs", "GoogleFonts", "Kinematics", "Points", "Rig2D", "Speech"]
    const direct: Array<string> = []
    const excluded: Array<string> = []
    for (const [key, source] of Object.entries(core.exports)) {
      if (key === "." || !Object.hasOwn(published.exports, key)) continue
      if (extensions.includes(key.slice(2))) excluded.push("/packages/core/" + source.slice(2))
      else direct.push(published.name + key.slice(1))
    }
    const files = yield* loaded(direct)
    expect(files.some((file) => file.endsWith("/packages/core/src/film.ts"))).toBe(true)
    expect(
      files.filter(
        (file) =>
          excluded.some((suffix) => file.endsWith(suffix)) ||
          file.includes("/packages/kit/src/") ||
          file.includes("/node_modules/@openbone/") ||
          file.endsWith("/speech/registry.ts") ||
          file.endsWith("/speech/whisper.ts"),
      ),
    ).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("importing corte leaves optional speech runtimes and mesh decoders unloaded", () =>
  Effect.gen(function* () {
    const published = yield* manifest("corte")
    const optional = Object.entries(published.peerDependenciesMeta ?? {}).flatMap(([name, peer]) =>
      peer.optional ? [name] : [],
    )
    const deferred = [...optional, "@gltf-transform/core", "@gltf-transform/extensions", "draco3dgltf", "meshoptimizer"]
    const files = yield* loaded([published.name])
    expect(files.some((file) => file.endsWith("/packages/corte/src/index.ts"))).toBe(true)
    expect(files.filter((file) => deferred.some((name) => file.includes(`/node_modules/${name}/`)))).toEqual([])
  }).pipe(Effect.provide(services)),
)
