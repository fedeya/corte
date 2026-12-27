import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import ts from "typescript"
import * as Corte from "corte-video"
import * as Kit from "corte-video/kit"
import * as Assets from "corte-video/Assets"
import * as Film from "corte-video/Film"
import * as GoogleFonts from "corte-video/GoogleFonts"
import * as Camera from "corte-video/Camera"
import * as ElevenLabs from "corte-video/ElevenLabs"
import * as Speech from "corte-video/Speech"
import * as CoreSpeech from "../packages/core/src/speech/speech.ts"
import * as Space from "corte-video/Space"
import * as Filters from "corte-video/Filters"
import * as Pixels from "corte-video/Pixels"
import * as Rasterizer from "corte-video/Rasterizer"
import * as VectorPath from "corte-video/Path"
import * as Kinematics from "corte-video/Kinematics"
import * as Physics from "corte-video/Physics"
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

const meshDecoders = ["@gltf-transform/core", "@gltf-transform/extensions", "draco3dgltf", "meshoptimizer"]
const assetReaders = ["wawoff2", "image-size", ...meshDecoders]
const spaceImports = new Set([
  "@corte/assets/internal/loader",
  "@corte/assets/internal/meshes",
  "@corte/assets/internal/mesh-geometry",
  "@corte/geometry/internal/build",
  "@corte/geometry/internal/curve",
  "@corte/core/internal/view",
  "@corte/core/internal/world",
  "@corte/core/internal/space-engine",
  "@corte/core/internal/shader",
  "@corte/core/internal/gpu",
])
const disciplines = ["effects", "geometry", "motion", "physics", "rigging", "space", "speech"]
const libraries = ["assets", "core", ...disciplines, "kit"]
const upstreamOf = (folder: string) => {
  switch (folder) {
    case "runtime":
    case "shapes":
      return []
    case "core":
      return ["runtime", "shapes", "assets", "audio"]
    case "audio":
    case "assets":
      return ["runtime"]
    case "speech":
      return ["core", "runtime"]
    case "geometry":
      return ["core", "shapes"]
    case "kit":
      return ["core", "assets", ...disciplines]
    case "physics":
      return ["core", "runtime", "space"]
    case "space":
      return ["assets", "core", "geometry", "runtime"]
    case "rigging":
      return ["core", "geometry", "runtime"]
    default:
      return ["core"]
  }
}

// These public entry points combine Core contracts with their creative implementations.
const contributors = new Map([
  ["Path", ["core", "geometry"]],
  ["Space", ["core", "geometry", "space"]],
  ["Speech", ["core", "speech"]],
  ["Transition", ["core", "effects"]],
])

it("shares implementations between direct imports and the published namespaces", () => {
  expect(Camera.start).toBe(Corte.Camera.start)
  expect(Camera.MoveOrderError).toBe(Corte.Camera.MoveOrderError)
  const sameMembers = <A extends object>(namespace: A, direct: A) => {
    expect(Object.keys(namespace).sort()).toEqual(Object.keys(direct).sort())
    for (const member in direct) expect(namespace[member], member).toBe(direct[member])
  }
  sameMembers(Corte.Assets, Assets)
  sameMembers(Corte.Film, Film)
  sameMembers(Corte.GoogleFonts, GoogleFonts)
  sameMembers(Corte.Path, VectorPath)
  sameMembers(Corte.Pixels, Pixels)
  sameMembers(Corte.Rasterizer, Rasterizer)
  sameMembers(Corte.Space, Space)
  sameMembers(Corte.Speech, Speech)
  sameMembers(Corte.ElevenLabs, ElevenLabs)
  sameMembers(Corte.Transition, Transition)
  expect(VectorPath).not.toHaveProperty("Drawing")
  expect(Space).not.toHaveProperty("file")
  expect(Space).not.toHaveProperty("Plane")
  for (const name of ["Dither", "Grain", "Posterize", "GradientMap", "Displace", "Holes"] as const) {
    expect(Filters[name]).toBe(Corte.Filters[name])
  }
  expect(Kinematics.reach).toBe(Corte.Kinematics.reach)
  expect(Physics.simulate).toBe(Corte.Physics.simulate)
  expect(Points.scatter).toBe(Corte.Points.scatter)
  expect(Rig2D.pose).toBe(Corte.Rig2D.pose)
  expect(Transition.isTransition(Corte.Transition.iris("1 second"))).toBe(true)
})

// Bun can resolve a sibling workspace through the root, even without a declared dependency.
// Check the actual imports, including type imports, re-exports and literal dynamic imports.
it.effect("keeps Runtime and Shapes independent and checks each package’s allowed imports", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const packages = path.resolve(import.meta.dirname, "../packages")
    const published = yield* manifest("corte")
    const violations: Array<string> = []
    for (const folder of ["runtime", "shapes", "audio", ...libraries]) {
      const owner = yield* manifest(folder)
      const allowed = new Set<string>()
      const upstream = upstreamOf(folder)
      for (const dependency of Object.keys(owner.dependencies)) {
        if (assetReaders.includes(dependency)) expect(folder).toBe("assets")
        if (dependency === "fft.js") expect(folder).toBe("audio")
        if (dependency === "earcut") expect(folder).toBe("geometry")
        if (dependency.startsWith("@openbone/")) expect(folder).toBe("rigging")
        if (dependency.startsWith("@dimforge/")) expect(folder).toBe("physics")
        if (!dependency.startsWith("@corte/")) continue
        const name = dependency.slice("@corte/".length)
        expect(upstream, folder).toContain(name)
        expect(owner.dependencies[dependency]).toBe("workspace:*")
        const provider = yield* manifest(name)
        for (const key of Object.keys(provider.exports)) {
          if (folder === "physics" && name === "space" && key === "./internal/rigid") {
            allowed.add(dependency + key.slice(1))
            continue
          }
          if (folder === "space" && key.startsWith("./internal/")) {
            const module = dependency + key.slice(1)
            if (spaceImports.has(module)) allowed.add(module)
            continue
          }
          if (folder === "core" && name === "assets") {
            if (
              [
                "./internal/files",
                "./internal/fonts",
                "./internal/images",
                "./internal/loader",
                "./internal/media-files",
                "./internal/meshes",
                "./internal/mesh-geometry",
              ].includes(key)
            ) {
              allowed.add(dependency + key.slice(1))
            }
            continue
          }
          if (key === "." || key.startsWith("./internal/")) continue
          if (name === "runtime" || name === "shapes" || name === "audio" || Object.hasOwn(published.exports, key)) {
            allowed.add(dependency + key.slice(1))
          }
        }
      }
      const src = path.join(packages, folder, "src")
      for (const file of yield* fs.readDirectory(src, { recursive: true })) {
        if (!file.endsWith(".ts")) continue
        const sourcePath = path.join(src, file)
        const source = yield* fs.readFileString(sourcePath)
        // Core's shared helpers cannot depend on a domain, even for types.
        const internal = path.join(src, "internal")
        const boundary = folder === "core" && sourcePath.startsWith(internal + path.sep) ? internal : src
        for (const { fileName } of ts.preProcessFile(source, true, true).importedFiles) {
          const reader = assetReaders.find((name) => fileName === name || fileName.startsWith(name + "/"))
          if (fileName.startsWith(".") || path.isAbsolute(fileName)) {
            if (path.resolve(path.dirname(sourcePath), fileName).startsWith(boundary + path.sep)) continue
          } else if (fileName.startsWith("@corte/")) {
            if (allowed.has(fileName)) continue
          } else if (reader !== undefined) {
            if (folder === "assets" && Object.hasOwn(owner.dependencies, reader)) continue
          } else if (fileName === "fft.js") {
            if (folder === "audio" && Object.hasOwn(owner.dependencies, fileName)) continue
          } else if (fileName === "earcut") {
            if (folder === "geometry" && Object.hasOwn(owner.dependencies, fileName)) continue
          } else if (fileName.startsWith("@openbone/")) {
            if (folder === "rigging" && Object.hasOwn(owner.dependencies, fileName)) continue
          } else if (fileName.startsWith("@dimforge/")) {
            if (folder === "physics" && Object.hasOwn(owner.dependencies, fileName)) continue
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

it.effect("checks public modules and Kit catalogs against their entry points, owners and implementation links", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const guide = yield* fs.readFileString(path.resolve(import.meta.dirname, "../PACKAGES.md"))
    const published = yield* manifest("corte")
    const modules = Object.keys(Corte)
    const recipes = Object.keys(Kit).sort()
    expect(Object.keys(published.exports).sort()).toEqual([".", "./kit", ...modules.map((name) => "./" + name)].sort())
    const owners = new Map<string, Array<string>>()
    for (const folder of [...libraries, "skia"]) {
      const owner = yield* manifest(folder)
      for (const [key, source] of Object.entries(owner.exports)) {
        if (key.startsWith("./internal/") || (key === "." && folder !== "skia")) continue
        const name = key === "." ? "Skia" : key.slice(2)
        owners.set(name, [...(owners.get(name) ?? []), folder])
        expect(guide).toContain(`[${name}](packages/${folder}/${source.slice(2)})`)
      }
    }
    expect([...owners.keys()].sort()).toEqual([...modules, ...recipes].sort())
    for (const [name, folders] of owners) {
      expect(recipes.includes(name), name).toBe(folders.includes("kit"))
      const expected = contributors.get(name)
      if (expected === undefined) expect(folders, name).toHaveLength(1)
      else {
        expect(folders, name).toEqual(expected)
        expect(guide).toContain(`[${name}](packages/corte/src/${name}.ts)`)
      }
    }
  }).pipe(Effect.provide(services)),
)

// A public subpath alone does not make all its exports public. Check types as well
// as values, including members reached through namespace imports in a discipline.
it.effect("composes disjoint contributions without hiding or replacing a member", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const packages = path.resolve(import.meta.dirname, "../packages")
    const program = ts.createProgram([path.join(packages, "corte/src/index.ts")], {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.NodeNext,
      allowImportingTsExtensions: true,
      noEmit: true,
    })
    const checker = program.getTypeChecker()
    const members = (file: string) => {
      const source = program.getSourceFile(path.join(packages, file))
      const symbol = source && checker.getSymbolAtLocation(source)
      if (!symbol) throw new Error(`Missing module ${file}`)
      return new Map(checker.getExportsOfModule(symbol).map((entry) => [entry.name, entry]))
    }
    // Resolve aliases all the way to the implementation. A forwarding export in
    // Space would otherwise satisfy the namespace identity checks above.
    const spatial = members("space/src/space.ts")
    for (const key of [
      "combine",
      "read",
      "placement",
      "along",
      "between",
      "project",
      "nodePlacement",
      "nodeCamera",
      "Light",
      "PointLight",
      "SpotLight",
      "Sky",
      "Instance",
      "Thing",
      "Group",
      "World",
      "Exposures",
    ]) {
      const member = spatial.get(key)
      if (!member) throw new Error(`Missing Space.${key}`)
      const target = member.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(member) : member
      const file = target.valueDeclaration?.getSourceFile().fileName
      expect(file && path.resolve(file), key).toContain(path.join(packages, "space", "src") + path.sep)
    }
    for (const [name, folders] of contributors) {
      const published = members(`corte/src/${name}.ts`)
      const seen = new Set<string>()
      for (const folder of folders) {
        const owner = yield* manifest(folder)
        for (const [key, symbol] of members(`${folder}/${owner.exports["./" + name]}`)) {
          const label = `${folder}/${name}.${key}`
          expect(seen.has(key), label).toBe(false)
          seen.add(key)
          expect(published.get(key) === symbol, label).toBe(true)
          const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
          // Re-exporting these classes with `export type` lets the bundled root
          // namespace promise constructors absent from the JavaScript bundle.
          if (label === "core/Path.Drawing" || label === "core/Space.Plane") {
            expect(target.flags & ts.SymbolFlags.Value, label).toBe(0)
          }
          expect(
            target.getJsDocTags(checker).some((tag) => tag.name === "internal"),
            label,
          ).toBe(false)
        }
      }
    }
  }).pipe(Effect.provide(services)),
)

// Vitest and the shared fixtures have already imported the root. Ask a fresh Bun process
// which modules it actually evaluated, including dependencies reached through other modules.
const modulesAfter = Effect.fnUntraced(function* (code: string, args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const script = code + "\nconsole.log(JSON.stringify(Object.keys(require.cache)))"
  const output = yield* spawner.string(ChildProcess.make("bun", ["-e", script, ...args]))
  const paths = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))(output)
  return paths.map((file) => file.replaceAll("\\", "/"))
})

const loaded = (entries: ReadonlyArray<string>) =>
  modulesAfter("for (const entry of process.argv.slice(1)) await import(entry)", entries)

it.effect("keeps spatial compilation, posing and rendering out of Video and Movie imports", () =>
  Effect.gen(function* () {
    const video = yield* loaded(["corte-video/Video", "corte-video/VideoUI", "corte-video/Movie"])
    expect(video.filter((file) => file.includes("/packages/space/src/"))).toEqual([])
    const spatial = yield* loaded(["corte-video/Space"])
    for (const entry of [
      "vocabulary",
      "world",
      "compiler/world",
      "compiler/materials",
      "compiler/resources",
      "meshes",
      "projection",
      "engine/math",
      "engine/resources",
      "engine/surfaces",
      "engine/animation",
      "engine/pose",
      "engine/inspect",
      "engine/renderer",
      "engine/gpu",
      "engine/source",
      "shader",
      "pass",
    ]) {
      expect(
        spatial.some((file) => file.endsWith(`/packages/space/src/${entry}.ts`)),
        entry,
      ).toBe(true)
    }
  }).pipe(Effect.provide(services)),
)

it.effect("loads scene and layout data without the code that draws or records it", () =>
  Effect.gen(function* () {
    // The published Space also installs the spatial builders. Check Core's contribution alone.
    const models = yield* loaded(["corte-video/Scene", "./packages/core/src/space.ts"])
    const text = yield* loaded(["corte-video/Text"])
    const cut = yield* loaded(["corte-video/Cut"])
    const picture = yield* loaded(["./packages/core/src/film/picture.ts"])
    expect(models.some((file) => file.endsWith("/packages/core/src/scene.ts"))).toBe(true)
    expect(models.filter((file) => file.includes("/packages/space/src/"))).toEqual([])
    expect(models.some((file) => file.endsWith("/packages/core/src/space.ts"))).toBe(true)
    expect(text.some((file) => file.endsWith("/packages/core/src/text.ts"))).toBe(true)
    expect(cut.some((file) => file.endsWith("/packages/core/src/cut.ts"))).toBe(true)
    expect(picture.some((file) => file.endsWith("/packages/core/src/film/picture.ts"))).toBe(true)
    const unexpected = (files: ReadonlyArray<string>, modules: ReadonlyArray<string>) =>
      modules.filter((name) => files.some((file) => file.endsWith(`/packages/core/src/${name}.ts`)))
    expect({
      models: unexpected(models, ["pixels"]),
      text: unexpected(text, ["render/rasterizer", "render/pixel-canvas"]),
      cut: unexpected(cut, ["film/timeline", "film/record", "film/layout", "film/prepare"]),
      picture: unexpected(picture, ["film/settle", "audio/placements", "audio/soundtrack"]),
    }).toEqual({ models: [], text: [], cut: [], picture: [] })
  }).pipe(Effect.provide(services)),
)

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
    const direct: Array<string> = []
    for (const key of Object.keys(core.exports)) {
      if (key === "." || !Object.hasOwn(published.exports, key)) continue
      if (contributors.has(key.slice(2))) continue
      direct.push(published.name + key.slice(1))
    }
    const files = yield* loaded(direct)
    expect(files.some((file) => file.endsWith("/packages/core/src/film.ts"))).toBe(true)
    expect(
      files.filter(
        (file) =>
          [...disciplines, "kit"].some((folder) => file.includes(`/packages/${folder}/src/`)) ||
          (file.includes("/packages/assets/src/") &&
            !["files.ts", "fonts.ts", "images.ts", "loader.ts", "media-files.ts", "meshes.ts", "mesh-geometry.ts"].some(
              (entry) => file.endsWith("/packages/assets/src/" + entry),
            )) ||
          file.includes("/node_modules/@openbone/") ||
          file.includes("/node_modules/earcut/") ||
          file.includes("/node_modules/image-size/") ||
          file.includes("/node_modules/wawoff2/"),
      ),
    ).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("processes and measures samples without loading a film or renderer", () =>
  Effect.gen(function* () {
    const audio = yield* manifest("audio")
    const core = yield* manifest("core")
    const cli = yield* manifest("cli")
    for (const consumer of [core, cli]) expect(consumer.dependencies["@corte/audio"]).toBe("workspace:*")
    expect(core.exports).not.toHaveProperty("./internal/listening")
    expect(core.exports).not.toHaveProperty("./internal/loudness")
    const entries = Object.values(audio.exports).map((file) => "./packages/audio/" + file.slice(2))
    const files = yield* loaded(entries)
    for (const entry of entries) {
      expect(
        files.some((file) => file.endsWith(entry.slice(1))),
        entry,
      ).toBe(true)
    }
    expect(files.filter((file) => /\/packages\/(core|cli|assets|skia|corte|kit)\/src\//.test(file))).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("reads media without loading Core, the CLI or the rendering packages", () =>
  Effect.gen(function* () {
    const files = yield* loaded(["./packages/assets/src/video.ts"])
    for (const module of ["assets/src/media.ts", "assets/src/video.ts", "runtime/src/ffmpeg.ts"]) {
      expect(
        files.some((file) => file.endsWith("/packages/" + module)),
        module,
      ).toBe(true)
    }
    expect(files.filter((file) => /\/packages\/(core|cli|skia|corte)\/src\//.test(file))).toEqual([])
    const core = yield* manifest("core")
    expect(core.exports).not.toHaveProperty("./internal/media")
    const cli = yield* manifest("cli")
    expect(cli.dependencies["@corte/assets"]).toBe("workspace:*")
    expect(Assets.FfmpegUnavailableError).toBe(Space.FfmpegUnavailableError)
    expect(Assets.FfmpegUnavailableError).toBe(Corte.Movie.FfmpegUnavailableError)
  }).pipe(Effect.provide(services)),
)

it.effect("loads the SVG reader with Runtime alone and shares the native loader with Skia", () =>
  Effect.gen(function* () {
    const files = yield* loaded(["./packages/assets/src/svg.ts"])
    expect(files.some((file) => file.endsWith("/packages/assets/src/svg.ts"))).toBe(true)
    expect(files.some((file) => file.endsWith("/packages/runtime/src/native.ts"))).toBe(true)
    expect(
      files.filter(
        (file) =>
          file.includes("/packages/core/src/") ||
          file.includes("/packages/skia/src/") ||
          file.includes("/node_modules/image-size/") ||
          file.includes("/node_modules/wawoff2/") ||
          file.endsWith("/packages/assets/src/provider.ts") ||
          file.endsWith("/packages/assets/src/google-fonts.ts"),
      ),
    ).toEqual([])
    const skia = yield* manifest("skia")
    expect(skia.dependencies["@corte/assets"]).toBe("workspace:*")
    expect(skia.dependencies["@corte/runtime"]).toBe("workspace:*")
    const core = yield* manifest("core")
    expect(core.exports).not.toHaveProperty("./internal/vector")
    expect(core.exports).not.toHaveProperty("./internal/native")
  }).pipe(Effect.provide(services)),
)

it.effect("loads font formats without Core, the remote provider, the catalog or the WOFF2 codec", () =>
  Effect.gen(function* () {
    const files = yield* loaded(["./packages/assets/src/font-files.ts"])
    expect(files.some((file) => file.endsWith("/packages/assets/src/font-files.ts"))).toBe(true)
    expect(
      files.filter(
        (file) =>
          file.includes("/packages/core/src/") ||
          file.includes("/node_modules/wawoff2/") ||
          file.endsWith("/packages/assets/src/provider.ts") ||
          file.endsWith("/packages/assets/src/google-fonts.ts"),
      ),
    ).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("keeps the default font independent of the generated family catalog", () =>
  Effect.gen(function* () {
    const provider = yield* loaded(["./packages/assets/src/provider.ts"])
    expect(provider.some((file) => file.endsWith("/packages/assets/src/provider.ts"))).toBe(true)
    expect(provider.some((file) => file.endsWith("/google-fonts.ts"))).toBe(false)
    expect(provider.some((file) => file.includes("/packages/core/src/"))).toBe(false)
    const catalog = yield* loaded(["corte-video/GoogleFonts"])
    expect(catalog.some((file) => file.endsWith("/packages/assets/src/google-fonts.ts"))).toBe(true)
    expect(catalog.some((file) => file.endsWith("/packages/assets/src/provider.ts"))).toBe(false)
    expect(catalog.some((file) => file.includes("/packages/core/src/"))).toBe(false)
  }).pipe(Effect.provide(services)),
)

it.effect("keeps local models out of Core and a direct ElevenLabs import", () =>
  Effect.gen(function* () {
    const core = yield* manifest("core")
    expect(Object.keys(CoreSpeech)).toEqual(["Voice", "Lexicon", "lexicon", "Pronunciation", "Word", "word"])
    expect(CoreSpeech.Voice).toBe(Speech.Voice)
    expect(CoreSpeech.lexicon).toBe(Speech.lexicon)
    expect(CoreSpeech.Word).toBe(Speech.Word)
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

it.effect("loads only the mesh format in use and keeps uncompressed models independent of compression codecs", () =>
  Effect.gen(function* () {
    const read = (path: string) =>
      modulesAfter(
        `
      import { Effect } from "effect"
      import * as BunServices from "@effect/platform-bun/BunServices"
      import { model, readMesh } from "./packages/assets/src/meshes.ts"
      await Effect.runPromise(readMesh(model(process.argv[1])).pipe(Effect.provide(BunServices.layer)))
    `,
        [path],
      )
    const obj = yield* read("examples/features/assets/teapot.obj")
    const glb = yield* read("examples/turbina/assets/Fox.glb")
    expect(obj.some((file) => file.endsWith("/packages/assets/src/obj.ts"))).toBe(true)
    expect(glb.some((file) => file.endsWith("/packages/assets/src/gltf.ts"))).toBe(true)
    expect(obj.filter((file) => file.includes("/@gltf-transform/") || file.endsWith("/assets/src/gltf.ts"))).toEqual([])
    expect(glb.filter((file) => file.endsWith("/assets/src/obj.ts"))).toEqual([])
    expect(
      [...obj, ...glb].filter(
        (file) =>
          /\/packages\/(core|skia|geometry|shapes)\/src\//.test(file) ||
          /\/node_modules\/(draco3dgltf|meshoptimizer)\//.test(file),
      ),
    ).toEqual([])
  }).pipe(Effect.provide(services)),
)

it.effect("importing corte leaves Kit, optional speech runtimes and mesh decoders unloaded", () =>
  Effect.gen(function* () {
    const published = yield* manifest("corte")
    const optional = Object.entries(published.peerDependenciesMeta ?? {}).flatMap(([name, peer]) =>
      peer.optional ? [name] : [],
    )
    const deferred = [...optional, ...meshDecoders]
    const files = yield* loaded([published.name])
    expect(files.some((file) => file.endsWith("/packages/corte/src/index.ts"))).toBe(true)
    expect(files.filter((file) => file.includes("/packages/kit/src/"))).toEqual([])
    expect(files.filter((file) => deferred.some((name) => file.includes(`/node_modules/${name}/`)))).toEqual([])
  }).pipe(Effect.provide(services)),
)
