import { expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema, Stream } from "effect"
import { Assets, Composition, Film, Movie, Resvg, Scene, Video } from "corte"
import { Rasterizer } from "corte/Rasterizer"
import * as Reuse from "../packages/core/src/internal/reuse.ts"
import { assets } from "../examples/hello-video/settings.ts"
import { services } from "./support.ts"

// Frames reused across renders: the same key, the same pixels, and anything a frame's pixels depend
// on that changes makes its key new.

const size = { width: 32, height: 16 }
const frameOf = (...children: ReadonlyArray<Scene.Node>) =>
  Scene.Frame({ ...size, root: Scene.Group({ fill: "#101018", children }) })
const rect = (fill: string) => Scene.Rect({ at: { x: 4, y: 4 }, width: 8, height: 8, fill })
const label = Scene.Text({ fontSize: 8, fill: "#FFFFFF", text: "hi" })
const logo = Scene.Image({ asset: Scene.AssetId.make("logo"), width: 8, height: 8 })

/**
 * A rasterizer that counts what it draws and draws each frame a colour of its own, so a frame read
 * from the cache is told from one drawn again.
 */
const counting = (backend: Rasterizer["Service"]["backend"] = "resvg") => {
  const drawn = { count: 0 }
  const rasterizer = Rasterizer.of({
    backend,
    prepare: () =>
      Effect.succeed({
        png: () => Effect.succeed(new Uint8Array()),
        rgba: (frame) =>
          Effect.sync(() => {
            drawn.count++
            return new Uint8Array(frame.width * frame.height * 4).fill(drawn.count % 256)
          }),
      }),
  })
  return { drawn, rasterizer }
}

const loadedWith = (images: ReadonlyArray<Assets.Image> = []) =>
  Effect.map(Assets.load(assets, { fps: 30, width: size.width }), (loaded) => ({
    ...loaded,
    images: new Map(images.map((image) => [image.id, image])),
  }))

const png = (byte: number): Assets.Image => ({
  id: Scene.AssetId.make("logo"),
  type: "image/png",
  width: 8,
  height: 8,
  bytes: new Uint8Array([137, 80, 78, 71, byte]),
})

/** Draws frames through a cache in `directory`, over `loaded`, with `rasterizer`. */
const through = Effect.fnUntraced(function* (
  directory: string,
  rasterizer: Rasterizer["Service"],
  loaded: Assets.Loaded,
  options: Omit<Reuse.Options, "directory"> = {},
) {
  const cache = yield* Reuse.make({ ...options, directory })
  const canvas = yield* cache.through(rasterizer).prepare(loaded)
  return { cache, canvas }
})

const temporary = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped())

it.live("reads a frame drawn by an earlier render, and draws one it hasn't seen", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const loaded = yield* loadedWith()
    const { drawn, rasterizer } = counting()
    const first = yield* through(directory, rasterizer, loaded)
    const red = yield* first.canvas.rgba(frameOf(rect("#FF0000")))
    expect(yield* first.cache.stats).toMatchObject({ hits: 0, misses: 1, stored: 1 })

    const second = yield* through(directory, rasterizer, loaded)
    expect(yield* second.canvas.rgba(frameOf(rect("#FF0000")))).toEqual(red)
    yield* second.canvas.rgba(frameOf(rect("#00FF00")))
    expect(drawn.count).toBe(2)
    expect(yield* second.cache.stats).toMatchObject({ hits: 1, misses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keys a frame by its background and its backend", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const loaded = yield* loadedWith()
    const frame = frameOf(rect("#FF0000"))
    const resvg = counting("resvg")
    const one = yield* through(directory, resvg.rasterizer, loaded)
    yield* one.canvas.rgba(frame)
    yield* one.canvas.rgba(frame, { background: "#000000" })
    expect(resvg.drawn.count).toBe(2)

    const skia = counting("skia-cpu")
    const other = yield* through(directory, skia.rasterizer, loaded)
    yield* other.canvas.rgba(frame)
    expect(skia.drawn.count).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws again the frames an image's new bytes change, under the same name, and only those", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { drawn, rasterizer } = counting()
    const before = yield* through(directory, rasterizer, yield* loadedWith([png(1)]))
    yield* before.canvas.rgba(frameOf(logo))
    yield* before.canvas.rgba(frameOf(rect("#FF0000")))
    yield* before.cache.stats

    const after = yield* through(directory, rasterizer, yield* loadedWith([png(2)]))
    yield* after.canvas.rgba(frameOf(logo))
    yield* after.canvas.rgba(frameOf(rect("#FF0000")))
    expect(yield* after.cache.stats).toMatchObject({ hits: 1, misses: 1 })
    expect(drawn.count).toBe(3)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws again the frames with text when a font's bytes change, under the same name, and only those", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { rasterizer } = counting()
    const loaded = yield* loadedWith()
    const before = yield* through(directory, rasterizer, loaded)
    yield* before.canvas.rgba(frameOf(label))
    yield* before.canvas.rgba(frameOf(rect("#FF0000")))
    yield* before.cache.stats

    const changed = {
      ...loaded,
      files: loaded.files.map((font) => ({ ...font, bytes: Uint8Array.from([...font.bytes, 0]) })),
    }
    const after = yield* through(directory, rasterizer, changed)
    yield* after.canvas.rgba(frameOf(label))
    yield* after.canvas.rgba(frameOf(rect("#FF0000")))
    expect(yield* after.cache.stats).toMatchObject({ hits: 1, misses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws a frame with a source of pixels or a video every time, and says so", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { drawn, rasterizer } = counting()
    const loaded = yield* loadedWith()
    const pixels = frameOf(Scene.Pixels({ source: "noise", width: 8, height: 8 }))
    const video = frameOf(Scene.Video({ asset: Scene.AssetId.make("clip"), time: 0, width: 8, height: 8 }))
    for (const _ of [1, 2]) {
      const { cache, canvas } = yield* through(directory, rasterizer, loaded)
      yield* canvas.rgba(pixels)
      yield* canvas.rgba(video)
      expect(yield* cache.stats).toMatchObject({ hits: 0, misses: 0, stored: 0, bypassed: { pixels: 1, video: 1 } })
    }
    expect(drawn.count).toBe(4)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws again a frame whose entry is corrupt, cut short or gone, and never returns its pixels", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* temporary
    const { rasterizer } = counting()
    const loaded = yield* loadedWith()
    const frame = frameOf(rect("#FF0000"))
    const first = yield* through(directory, rasterizer, loaded)
    yield* first.canvas.rgba(frame)
    yield* first.cache.stats
    const [shard] = (yield* fs.readDirectory(directory)).filter((name) => !name.startsWith("."))
    const [name] = yield* fs.readDirectory(path.join(directory, shard!))
    const file = path.join(directory, shard!, name!)
    const entry = yield* fs.readFile(file)

    const damaged = Uint8Array.from(entry)
    damaged[damaged.length - 6] = (damaged.at(-6) ?? 0) ^ 0xff
    for (const bytes of [damaged, entry.subarray(0, entry.length - 10), entry.subarray(0, 8)]) {
      yield* fs.writeFile(file, bytes)
      const again = yield* through(directory, rasterizer, loaded)
      const pixels = yield* again.canvas.rgba(frame)
      expect(yield* again.cache.stats).toMatchObject({ hits: 0, misses: 1, rejected: 1, stored: 1 })
      // Drawn again, and kept again: the next render reads it.
      expect(pixels[0]).not.toBe(entry[0])
    }
    yield* fs.remove(file)
    const gone = yield* through(directory, rasterizer, loaded)
    yield* gone.canvas.rgba(frame)
    expect(yield* gone.cache.stats).toMatchObject({ hits: 0, misses: 1, rejected: 0 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws a frame once when frames like it are asked for at the same time", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { drawn, rasterizer } = counting()
    const { cache, canvas } = yield* through(directory, rasterizer, yield* loadedWith())
    const frames = yield* Effect.forEach([1, 2, 3, 4], () => canvas.rgba(frameOf(rect("#FF0000"))), {
      concurrency: "unbounded",
    })
    expect(drawn.count).toBe(1)
    expect(new Set(frames.map((frame) => frame[0]))).toEqual(new Set([1]))
    expect(yield* cache.stats).toMatchObject({ hits: 3, misses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keeps the cache under its limit, dropping the entries read longest ago", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { rasterizer } = counting()
    const loaded = yield* loadedWith()
    const colours = ["#FF0000", "#00FF00", "#0000FF", "#FFFF00"]
    const first = yield* through(directory, rasterizer, loaded)
    // Written apart in time, so the order they were written in is the order of their times.
    for (const colour of colours) {
      yield* first.canvas.rgba(frameOf(rect(colour)))
      yield* first.cache.stats
      yield* Effect.sleep(Duration.millis(10))
    }
    const all = yield* Reuse.prune({ directory })
    expect(all).toMatchObject({ entries: 4, evicted: 0 })
    const each = all.bytes / 4

    // The first colour read again, after the rest were written: the others are older.
    yield* Effect.sleep(Duration.millis(20))
    const second = yield* through(directory, rasterizer, loaded, { limit: Math.ceil(each * 2) })
    yield* second.canvas.rgba(frameOf(rect("#FF0000")))
    expect(yield* second.cache.prune).toMatchObject({ entries: 2, evicted: 2 })

    const third = yield* through(directory, rasterizer, loaded)
    yield* third.canvas.rgba(frameOf(rect("#FF0000")))
    yield* third.canvas.rgba(frameOf(rect("#00FF00")))
    yield* third.canvas.rgba(frameOf(rect("#0000FF")))
    expect(yield* third.cache.stats).toMatchObject({ hits: 1, misses: 2 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

// A film of two shots, the second fading in over the first, drawn by resvg.

const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ text: Schema.String }),
  view: (h, { text }) =>
    h.group
      .style({ fill: "#101018" })
      .children(h.label.geometry({ align: "center" }).style({ fontSize: 14, fill: "#F4F1EA" }).children(text)),
})

const film = ({ lead, first, second }: { readonly lead: number; readonly first: string; readonly second: string }) =>
  Film.composition({
    video: { width: 64, height: 36, fps: 10 },
    assets,
    timeline: () =>
      Effect.gen(function* () {
        if (lead > 0) {
          yield* Film.shot(Card, Effect.as(Effect.sleep(Duration.millis(lead * 100)), { text: "lead" }), {
            key: "lead",
          })
        }
        yield* Film.shot(Card, Effect.as(Effect.sleep("1 second"), { text: first }), { key: "first" })
        yield* Film.shot(Card, Effect.as(Effect.sleep("1 second"), { text: second }), {
          key: "second",
          enter: { kind: "fade", over: "0.4 seconds" },
        })
      }),
  })

/** Each frame's RGBA as `Movie.frames` draws it, through a cache in `directory` when one is given. */
const framesOf = Effect.fnUntraced(function* (composition: ReturnType<typeof film>, directory?: string) {
  const prepared = yield* Composition.prepare(composition, undefined)
  const resvg = yield* Effect.service(Rasterizer).pipe(Effect.provide(Resvg.layer))
  const cache = directory === undefined ? undefined : yield* Reuse.make({ directory })
  const frames = yield* Movie.frames(prepared, { concurrency: 4 }).pipe(
    Stream.map(({ rgba }) => rgba),
    Stream.runCollect,
    Effect.provideService(Rasterizer, cache === undefined ? resvg : cache.through(resvg)),
  )
  // Their bytes, whichever kind of array the backend or the cache gave.
  const bytes = Array.from(frames, (rgba) => Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength))
  return { frames: bytes, stats: cache === undefined ? Reuse.empty : yield* cache.stats }
})

it.live("draws a revised film as a clean render does, reusing the frames the revision leaves alone", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const original = { lead: 0, first: "Uno", second: "Dos" }
    yield* framesOf(film(original), directory)

    // The second shot's title changed: the first shot's frames up to the fade are read, the fade's
    // and the second shot's drawn, and every frame is the clean render's.
    const revised = { ...original, second: "Tres" }
    const clean = yield* framesOf(film(revised))
    const reused = yield* framesOf(film(revised), directory)
    expect(reused.frames).toEqual(clean.frames)
    // Read: the first shot's 6 frames before the fade. Drawn: the fade's 4, and the new title once,
    // which its other 9 frames share.
    expect(reused.stats).toMatchObject({ hits: 6 + 9, misses: 4 + 1 })

    // A shot put in front moves every frame later: the same pictures at other frames are read.
    const shifted = { ...revised, lead: 5 }
    const later = yield* framesOf(film(shifted), directory)
    expect(later.frames).toEqual((yield* framesOf(film(shifted))).frames)
    expect(later.frames.slice(5)).toEqual(clean.frames)
    expect(later.stats).toMatchObject({ hits: 20 + 4, misses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)
