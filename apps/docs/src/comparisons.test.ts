import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import { comparison, layers, race, takes } from "./comparisons.ts"
import { Competitor, SiteRoute } from "./routes.ts"

const unindent = (code: string) => code.replaceAll(/^ +/gm, "")
const Timeline = Schema.fromJsonString(
  Schema.Struct({
    shots: Schema.Array(Schema.Struct({ key: Schema.String, startFrame: Schema.Int, durationInFrames: Schema.Int })),
    sounds: Schema.Array(
      Schema.Struct({ source: Schema.String, startFrame: Schema.Int, caption: Schema.optional(Schema.String) }),
    ),
  }),
)

it.effect("keeps the race examples, cut points and inspection evidence in step", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* path.fromFileUrl(new URL("../public/compare/", import.meta.url))
    const files = yield* fs.readDirectory(directory)
    const source = (file: string) => fs.readFileString(path.join(directory, path.basename(file)))
    const film = unindent(yield* source("Perihelion.ts"))
    for (const layer of layers) {
      expect(files).toContain(`${layer.id}.${layer.id === "fly" ? "mp4" : "jpg"}`)
      expect(film).toContain(layer.example.code)
    }
    for (const { href } of race.proof) expect(files).toContain(path.basename(href))
    for (const asset of ["launch-media.zip", "flat.m4a", "ducked.m4a"]) expect(files).toContain(asset)
    for (const { code } of [race.cue, race.duck]) expect(film).toContain(code)
    for (const take of takes) {
      const timeline = yield* Schema.decodeEffect(Timeline)(yield* source(`${take.id}.json`))
      expect(timeline.shots).toContainEqual({ key: "Tunnel", startFrame: take.cut, durationInFrames: 90 })
      expect(timeline.sounds).toContainEqual({ source: "Twin turbine", startFrame: take.engine })
      expect(timeline.sounds.some((sound) => sound.caption === take.line)).toBe(true)
      expect(take.cut - take.engine).toBe(27)
      expect(yield* source(`${take.id}.vtt`)).toContain(take.line)
      for (const ext of ["mp4", "jpg"]) expect(files).toContain(`${take.id}.${ext}`)
    }
    for (const engine of Competitor.literals) {
      const page = comparison(engine)
      expect(SiteRoute.parse(page.path)).toMatchObject({ value: { _tag: "Compare", params: { engine } } })
      for (const asset of [page.film.movie, page.film.poster, page.film.source, page.film.captions, page.movie]) {
        expect(files).toContain(path.basename(asset))
      }
      const captions = yield* source(page.film.captions)
      expect(captions).toMatch(/^WEBVTT/)
      expect(captions).toContain(page.name)
      expect(captions).toContain("corte")
      const example = unindent(yield* source(page.source))
      for (const excerpt of [...page.timingExample.code.split("\n"), page.mix.code]) expect(example).toContain(excerpt)
      expect(page.commands.code).toContain(`@${page.version}`)
    }
  }).pipe(Effect.provide(BunServices.layer)),
)
