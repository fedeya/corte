import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import ts from "typescript"
import { Film, Foley, Futz, Look } from "corte-video"
import * as DirectFoley from "corte-video/Foley"
import * as DirectFutz from "corte-video/Futz"
import * as DirectLook from "corte-video/Look"
import station from "../examples/kit/Station.ts"
import { clipsOf } from "./fixtures/mix.ts"
import { services } from "./support.ts"

const Manifest = Schema.fromJsonString(
  Schema.Struct({
    name: Schema.String,
    exports: Schema.Record(Schema.String, Schema.String),
    dependencies: Schema.Record(Schema.String, Schema.String),
  }),
)

// Bun can resolve a sibling workspace through the root, even without a declared dependency.
// Check the actual imports, including type imports, re-exports and literal dynamic imports.
it.effect("keeps Core independent and lets Kit use only Core modules a film can import", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const packages = path.resolve(import.meta.dirname, "../packages")
    const manifest = (folder: string) =>
      fs.readFileString(path.join(packages, folder, "package.json")).pipe(Effect.flatMap(Schema.decodeEffect(Manifest)))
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

it("exports the same Kit functions from the package and each module", () => {
  expect(DirectFoley.chime).toBe(Foley.chime)
  expect(DirectFutz.radio).toBe(Futz.radio)
  expect(DirectLook.grain).toBe(Look.grain)
})

it.effect("plays the station jingle through the radio and redraws the same grain after a seek", () =>
  Effect.gen(function* () {
    const film = yield* Film.prepare(station, undefined)
    const [jingle] = clipsOf(film)
    expect(jingle?.name).toContain("corte/chime")
    expect(jingle?.filters.map((filter) => filter._tag)).toEqual(Futz.radio().map((filter) => filter._tag))
    const at = (frame: number) => film.sceneAt(Film.FrameIndex.make(frame))
    const later = yield* at(12)
    expect(later.root.layer?.filters).toHaveLength(1)
    expect((yield* at(0)).root.layer?.filters).not.toEqual(later.root.layer?.filters)
    expect(yield* at(12)).toEqual(later)
  }).pipe(Effect.provide(services)),
)
