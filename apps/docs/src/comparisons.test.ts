import { BunServices } from "@effect/platform-bun"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path, Schema } from "effect"
import * as Digest from "effect/crypto/Digest"
import { comparison, firstLight, layers, race, takes, turbine } from "./comparisons.ts"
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

const Snapshot = Schema.Struct({
  counts: Schema.Struct({ unchanged: Schema.Int, changed: Schema.Int, incomparable: Schema.Int }),
})
const Checks = Schema.fromJsonString(
  Schema.Struct({
    snapshot: Schema.Struct({
      longerLine: Snapshot,
      tunnelOffset: Snapshot,
      restored: Snapshot,
      differentInput: Snapshot,
    }),
    rhythm: Schema.Struct({
      matchingRender: Schema.Struct({
        identity: Schema.Struct({ status: Schema.String }),
        cuts: Schema.Array(Schema.Int),
      }),
      sameDurationDifferentMix: Schema.Struct({ code: Schema.String }),
    }),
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
    expect(files).toContain(path.basename(turbine.clip))
    expect(film).toContain(turbine.sync.code)
    expect(film).toContain('Sound.synth("Twin turbine"')
    for (const layer of layers) {
      expect(files).toContain(`${layer.id}.${layer.id === "fly" ? "mp4" : "jpg"}`)
      expect(film).toContain(layer.example.code)
    }
    for (const { href } of race.proof) expect(files).toContain(path.basename(href))
    for (const asset of ["launch-media.zip", "flat.m4a", "ducked.m4a"]) expect(files).toContain(asset)
    for (const { code } of [race.cue, race.duck]) expect(film).toContain(code)
    const { snapshot, rhythm } = yield* Schema.decodeEffect(Checks)(yield* source("checks.json"))
    expect(snapshot.longerLine.counts).toMatchObject({ changed: 1, unchanged: 3 })
    expect(snapshot.tunnelOffset.counts).toMatchObject({ changed: 3, unchanged: 1 })
    expect(snapshot.restored.counts.unchanged).toBe(4)
    expect(snapshot.differentInput.counts.incomparable).toBe(3)
    expect(rhythm.matchingRender).toMatchObject({ identity: { status: "matched" }, cuts: [takes[1].cut] })
    expect(rhythm.sameDurationDifferentMix.code).toBe("render_mismatch_error")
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
      expect(example).toContain(path.basename(turbine.clip))
      for (const excerpt of [...page.timingExample.code.split("\n"), page.mix.code]) expect(example).toContain(excerpt)
      expect(page.commands.code).toContain(`@${page.version}`)
    }
  }).pipe(Effect.provide(BunServices.layer)),
)

const RenderedCut = Schema.Struct({
  timeline: Schema.Struct({
    shots: Schema.Array(Schema.Struct({ key: Schema.String, startFrame: Schema.Int, durationInFrames: Schema.Int })),
    sounds: Schema.Array(Schema.Struct({ caption: Schema.optional(Schema.String) })),
  }),
  rhythm: Schema.Struct({ identity: Schema.Struct({ status: Schema.String }) }),
  render: Schema.Struct({
    incremental: Schema.Struct({
      frames: Schema.Int,
      segments: Schema.Struct({ framesReused: Schema.Int, reused: Schema.Int }),
    }),
  }),
})
const ProductionReport = Schema.fromJsonString(
  Schema.Struct({
    sourceSha256: Schema.String,
    frame: Schema.Struct({ computes: Schema.Array(Schema.Struct({ program: Schema.String, count: Schema.Int })) }),
    night: RenderedCut,
    dawn: RenderedCut,
    rebuild: Schema.Struct({ dawn: Schema.Struct({ segments: Schema.Struct({ framesReused: Schema.Int }) }) }),
  }),
)

it.effect("matches the First Light edit diagrams, narration and reuse figures to the two renders", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* path.fromFileUrl(new URL("../public/compare/", import.meta.url))
    const files = yield* fs.readDirectory(directory)
    const source = (file: string) => fs.readFileString(path.join(directory, path.basename(file)))
    for (const asset of [
      firstLight.movie,
      firstLight.poster,
      firstLight.source,
      firstLight.captions,
      firstLight.soundCues,
      firstLight.report,
    ]) {
      expect(files).toContain(path.basename(asset))
    }
    const film = yield* source(firstLight.source)
    expect(unindent(film)).toContain(unindent(firstLight.script.code))
    const captions = yield* source(firstLight.captions)
    expect(captions).not.toMatch(/Remotion|HyperFrames/)
    const soundCues = yield* source(firstLight.soundCues)
    expect(soundCues).toContain("A train rushes past")
    expect(film).toContain("view: Subtitle")
    expect(film).toContain("GoogleFonts.Limelight()")
    const report = yield* Schema.decodeEffect(ProductionReport)(yield* source(firstLight.report))
    const hash = yield* Digest.Digest.use((digest) =>
      digest.digestHex(Digest.sha256, new TextEncoder().encode(film)),
    ).pipe(Effect.provide(Digest.layerWebCrypto))
    expect(hash).toBe(report.sourceSha256)
    for (const { caption } of report.dawn.timeline.sounds) {
      if (!caption) continue
      expect(captions).toContain(caption)
      expect(soundCues).not.toContain(caption)
    }
    expect(report.frame.computes).toContainEqual({ program: "Stardust", count: 96_000 })
    expect(report.night.render.incremental.segments.framesReused).toBe(0)
    expect(report.dawn.render.incremental).toMatchObject({ frames: 1440, segments: { framesReused: 1080 } })
    expect(report.dawn.render.incremental.segments.reused).toBeGreaterThan(0)
    expect(report.rebuild.dawn.segments.framesReused).toBe(0)
    for (const edit of firstLight.edits) {
      const take = report[edit.id]
      expect(take.rhythm.identity.status).toBe("matched")
      expect(take.timeline.sounds.some((sound) => sound.caption === edit.line)).toBe(true)
      expect(
        take.timeline.shots
          .filter((shot) => shot.startFrame >= 40 * 24 && shot.startFrame < 50 * 24)
          .map((shot) => ({ name: shot.key, seconds: shot.durationInFrames / 24 })),
      ).toEqual(edit.shots)
      for (const ext of ["jpg", "mp4", "vtt"]) expect(files).toContain(`first-light-${edit.id}.${ext}`)
      expect(yield* source(`first-light-${edit.id}.vtt`)).toContain(edit.line)
    }
  }).pipe(Effect.provide(BunServices.layer)),
)
