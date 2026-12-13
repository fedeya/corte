import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import ts from "typescript"
import * as Corte from "corte-video"
import * as Camera from "corte-video/Camera"
import * as ElevenLabs from "corte-video/ElevenLabs"
import * as Speech from "corte-video/Speech"
import * as CoreSpeech from "../packages/core/src/speech/speech.ts"
import * as Space from "corte-video/Space"
import * as Filters from "corte-video/Filters"
import * as VectorPath from "corte-video/Path"
import * as Kinematics from "corte-video/Kinematics"
import * as Points from "corte-video/Points"
import * as Rig2D from "corte-video/Rig2D"
import * as Transition from "corte-video/Transition"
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

const disciplines = ["effects", "geometry", "motion", "rigging", "speech"]
const libraries = ["core", ...disciplines, "kit"]
const upstreamOf = (folder: string) => {
  switch (folder) {
    case "runtime":
      return []
    case "core":
      return ["runtime"]
    case "speech":
      return ["core", "runtime"]
    case "kit":
      return ["core", ...disciplines]
    case "rigging":
      return ["core", "geometry"]
    default:
      return ["core"]
  }
}

// These public entry points combine Core contracts with their creative implementations.
const shared = new Set(["./Path", "./Space", "./Speech", "./Transition"])

it("shares implementations between direct imports and the published namespaces", () => {
  expect(Camera.start).toBe(Corte.Camera.start)
  expect(Camera.MoveOrderError).toBe(Corte.Camera.MoveOrderError)
  expect(Speech.Voice).toBe(Corte.Speech.Voice)
  expect(Speech.SpeechError).toBe(Corte.Speech.SpeechError)
  expect(Speech.model).toBe(Corte.Speech.model)
  expect(Speech.Transcriber).toBe(Corte.Speech.Transcriber)
  expect(ElevenLabs.voice).toBe(Corte.ElevenLabs.voice)
  expect(Space.view).toBe(Corte.Space.view)
  expect(Space.tags).toBe(Corte.Space.tags)
  expect(Space.input).toBe(Corte.Space.input)
  expect(Space.sweep).toBe(Corte.Space.sweep)
  for (const name of ["Dither", "Grain", "Posterize", "GradientMap", "Displace", "Holes"] as const) {
    expect(Filters[name]).toBe(Corte.Filters[name])
  }
  expect(VectorPath.trim).toBe(Corte.Path.trim)
  expect(VectorPath.region).toBe(Corte.Path.region)
  expect(Kinematics.reach).toBe(Corte.Kinematics.reach)
  expect(Points.scatter).toBe(Corte.Points.scatter)
  expect(Rig2D.pose).toBe(Corte.Rig2D.pose)
  expect(Transition.make).toBe(Corte.Transition.make)
  expect(Transition.fade).toBe(Corte.Transition.fade)
  expect(Transition.isTransition(Corte.Transition.iris("1 second"))).toBe(true)
})

// Bun can resolve a sibling workspace through the root, even without a declared dependency.
// Check the actual imports, including type imports, re-exports and literal dynamic imports.
it.effect("keeps Core independent and lets creative libraries use only declared public modules", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const packages = path.resolve(import.meta.dirname, "../packages")
    const published = yield* manifest("corte")
    const violations: Array<string> = []
    for (const folder of ["runtime", ...libraries]) {
      const owner = yield* manifest(folder)
      const allowed = new Set<string>()
      const upstream = upstreamOf(folder)
      for (const dependency of Object.keys(owner.dependencies)) {
        if (dependency === "earcut") expect(folder).toBe("geometry")
        if (dependency.startsWith("@openbone/")) expect(folder).toBe("rigging")
        if (!dependency.startsWith("@corte/")) continue
        const name = dependency.slice("@corte/".length)
        expect(upstream, folder).toContain(name)
        expect(owner.dependencies[dependency]).toBe("workspace:*")
        const provider = yield* manifest(name)
        for (const key of Object.keys(provider.exports)) {
          if (key !== "." && (name === "runtime" || Object.hasOwn(published.exports, key))) {
            allowed.add(dependency + key.slice(1))
          }
        }
      }
      const src = path.join(packages, folder, "src")
      for (const file of yield* fs.readDirectory(src, { recursive: true })) {
        if (!file.endsWith(".ts")) continue
        const source = yield* fs.readFileString(path.join(src, file))
        for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
          if (fileName.startsWith(".") || path.isAbsolute(fileName)) {
            if (path.resolve(src, path.dirname(file), fileName).startsWith(src + path.sep)) continue
          } else if (fileName.startsWith("@corte/")) {
            if (allowed.has(fileName)) continue
          } else if (fileName === "earcut") {
            if (folder === "geometry" && Object.hasOwn(owner.dependencies, fileName)) continue
          } else if (fileName.startsWith("@openbone/")) {
            if (folder === "rigging" && Object.hasOwn(owner.dependencies, fileName)) continue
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
    for (const folder of [...libraries, "skia"]) {
      const owner = yield* manifest(folder)
      for (const [key, source] of Object.entries(owner.exports)) {
        if (key.startsWith("./internal/") || (key === "." && folder !== "skia")) continue
        const name = key === "." ? "Skia" : key.slice(2)
        if (folder !== "core" || !shared.has(key)) owners.push(name)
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

it.effect("imports Scene and Film independently of the order of other imports", () =>
  Effect.gen(function* () {
    for (const entry of ["Scene", "Film"]) {
      const files = yield* loaded(["corte-video/" + entry])
      expect(files.some((file) => file.endsWith("/packages/core/src/" + entry.toLowerCase() + ".ts"))).toBe(true)
      expect(files.some((file) => file.includes("/packages/effects/src/"))).toBe(false)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("imports filmmaking primitives without bringing in providers, creative libraries or Kit", () =>
  Effect.gen(function* () {
    const core = yield* manifest("core")
    const published = yield* manifest("corte")
    const extensions = ["GoogleFonts"]
    const direct: Array<string> = []
    const excluded: Array<string> = []
    for (const [key, source] of Object.entries(core.exports)) {
      if (key === "." || !Object.hasOwn(published.exports, key)) continue
      if (shared.has(key)) continue
      if (extensions.includes(key.slice(2))) excluded.push("/packages/core/" + source.slice(2))
      else direct.push(published.name + key.slice(1))
    }
    const files = yield* loaded(direct)
    expect(files.some((file) => file.endsWith("/packages/core/src/film.ts"))).toBe(true)
    expect(
      files.filter(
        (file) =>
          excluded.some((suffix) => file.endsWith(suffix)) ||
          [...disciplines, "kit"].some((folder) => file.includes(`/packages/${folder}/src/`)) ||
          file.includes("/node_modules/@openbone/") ||
          file.includes("/node_modules/earcut/"),
      ),
    ).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps local models out of Core and a direct ElevenLabs import", () =>
  Effect.gen(function* () {
    const core = yield* manifest("core")
    expect(Object.keys(CoreSpeech)).toEqual(["Voice"])
    expect(CoreSpeech.Voice).toBe(Speech.Voice)
    const speech = yield* manifest("speech")
    const runtime = yield* manifest("runtime")
    for (const name of ["onnxruntime-node", "phonemizer", "@huggingface/tokenizers"]) {
      expect(core.peerDependenciesMeta?.[name]).toBeUndefined()
      const owner = name === "onnxruntime-node" ? runtime : speech
      expect(owner.peerDependenciesMeta?.[name]?.optional).toBe(true)
    }
    const files = yield* loaded(["./packages/core/src/index.ts", "corte-video/ElevenLabs"])
    expect(files.some((file) => file.endsWith("/packages/speech/src/eleven-labs.ts"))).toBe(true)
    expect(files.some((file) => file.endsWith("/packages/runtime/src/model.ts"))).toBe(false)
    expect(files.filter((file) => /\/packages\/speech\/src\/(registry|whisper|model)\.ts$/.test(file))).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("reading printed text uses the model runtime independently of speech", () =>
  Effect.gen(function* () {
    const files = yield* loaded(["./packages/cli/src/reading/reader-install.ts"])
    expect(files.some((file) => file.endsWith("/packages/runtime/src/model.ts"))).toBe(true)
    expect(files.filter((file) => file.includes("/packages/speech/src/"))).toEqual([])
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
