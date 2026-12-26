import { expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema, Stream } from "effect"
import { Assets, Film, Movie, Pixels, Scene, Skia, Transition, Video } from "corte-video"
import { vi } from "vitest"
import { make as rasterizerOf, Rasterizer } from "corte-video/Rasterizer"
import * as Trace from "../src/render/trace.ts"
import * as Reuse from "../src/render/reuse.ts"
import { format } from "../src/render/cache/model.ts"
import { assets, defaultFont } from "../../../examples/hello-video/settings.ts"
import { mono, services } from "../../../tests/support.ts"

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
 * from the cache is told from one drawn again. It asks for the sources and the videos the frame's
 * top nodes show, as Skia does.
 */
const counting = Effect.gen(function* () {
  const drawn = { count: 0 }
  const rasterizer = yield* rasterizerOf((loaded) =>
    Effect.succeed({
      png: () => Effect.succeed(new Uint8Array()),
      rgba: (frame) =>
        Effect.gen(function* () {
          for (const node of frame.root.children) {
            if (node._tag === "Pixels") {
              const canvas = { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4) }
              const inputs = new Map(
                (node.inputs ?? []).map((input) => {
                  const { width, height } = input.width === "fill" ? canvas : input
                  return [input.name, { width, height, rgba: new Uint8Array(width * height * 4) }] as const
                }),
              )
              yield* Trace.fill(node.source, loaded.sources.get(node.source)!, canvas, node.params ?? {}, inputs)
            }
            const video = node._tag === "Video" ? loaded.videos.get(node.asset) : undefined
            if (node._tag === "Video" && video?.kind === "raster") yield* Trace.frameAt(node.asset, video, node.time)
          }
          drawn.count++
          return new Uint8Array(frame.width * frame.height * 4).fill(drawn.count % 256)
        }).pipe(Effect.orDie),
    }),
  )
  return { drawn, rasterizer: Trace.reporting(rasterizer) }
})

/** A source of pixels that fills its canvas with `shade`, and a video whose every frame is `shown`. */
const drawers = (shade: number, shown: number) => ({
  sources: new Map<string, Pixels.Drawer>([
    ["fill", { fill: (canvas) => Effect.sync(() => void canvas.rgba.fill(shade)) }],
  ]),
  videos: new Map<Scene.AssetId, Assets.DecodedVideo>([
    [
      Scene.AssetId.make("clip"),
      {
        kind: "raster",
        id: Scene.AssetId.make("clip"),
        from: "clip.mp4",
        width: 8,
        height: 8,
        seconds: 1,
        frames: 30,
        alpha: false,
        sound: undefined,
        frameAt: (at) =>
          Effect.succeed({
            index: Assets.PictureIndex.make(Math.round(Duration.toSeconds(Duration.fromInputUnsafe(at)) * 30)),
            start: Duration.fromInputUnsafe(at),
            width: 8,
            height: 8,
            rgba: new Uint8Array(8 * 8 * 4).fill(shown),
          }),
      },
    ],
  ]),
})

const loadedWith = (images: ReadonlyArray<Assets.Image> = [], drawn = drawers(1, 1)) =>
  Effect.map(Assets.load(assets, { fps: 30, width: size.width }), (loaded) => ({
    ...loaded,
    ...drawn,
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
  device = "cpu",
) {
  const cache = yield* Reuse.make(device, { ...options, directory })
  const canvas = yield* cache.through(rasterizer).prepare(loaded)
  return { cache, canvas }
})

const temporary = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped())

it.live("reads a frame drawn by an earlier render, and draws one it hasn't seen", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const loaded = yield* loadedWith()
    const { drawn, rasterizer } = yield* counting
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

it.live("keeps a shader native and checks its program before reusing frames and segments", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const file = path.join(directory, "segment.mp4")
    const skia = yield* Effect.service(Rasterizer).pipe(Effect.provide(Skia.layer))
    const frame = frameOf(Scene.Pixels({ source: "Wash", params: { amount: 1 }, ...size }))
    const prepare = Effect.fnUntraced(function* (channel: "red" | "blue") {
      const source = Pixels.source("Wash", {
        params: Schema.Struct({ amount: Schema.Finite }),
        sksl: Pixels.sksl`half4 main(float2 p) { return half4(${channel === "red" ? "amount,0,0" : "0,0,amount"},1); }`,
      })
      const loaded = yield* Assets.load({ sources: [source] }, { fps: 30, width: size.width })
      const drawer = loaded.sources.get("Wash")
      if (drawer === undefined) return expect.unreachable()
      const fill = vi.spyOn(drawer, "fill")
      const plain = yield* (yield* skia.prepare(loaded)).rgba(frame)
      const { cache, canvas } = yield* through(directory, skia, loaded)
      return { loaded, cache, canvas, fill, plain }
    })
    const red = yield* prepare("red")
    expect(Buffer.compare(yield* red.canvas.rgba(frame), red.plain)).toBe(0)
    expect(yield* red.cache.stats).toMatchObject({ stored: 1 })
    expect(Buffer.compare(yield* red.canvas.rgba(frame), red.plain)).toBe(0)
    expect(yield* red.cache.stats).toMatchObject({ hits: 1 })
    expect(red.fill).not.toHaveBeenCalled()
    const keyOf = yield* red.cache.keys(red.loaded)
    const keys = [yield* keyOf(frame, undefined)]
    const segment = yield* red.cache.segments.keyOf("encoder", keys)
    yield* fs.writeFile(file, new Uint8Array([1, 2, 3]))
    yield* red.cache.segments.keep(segment, keys, file, [0xff_00_00])
    yield* red.cache.stats
    expect((yield* red.cache.segments.read(segment, red.loaded, file, 1))._tag).toBe("Reused")
    expect(red.fill).not.toHaveBeenCalled()
    const blue = yield* prepare("blue")
    expect((yield* blue.cache.segments.read(segment, blue.loaded, file, 1))._tag).toBe("Changed")
    expect(blue.plain).not.toEqual(red.plain)
    expect(Buffer.compare(yield* blue.canvas.rgba(frame), blue.plain)).toBe(0)
    expect(yield* blue.cache.stats).toMatchObject({ changed: 1, misses: 1 })
    expect(blue.fill).not.toHaveBeenCalled()
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keys a shader source and a filter by the contents of their buffers across renders", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const skia = yield* Effect.service(Rasterizer).pipe(Effect.provide(Skia.layer))
    const colors = Pixels.input.list("colors", { size: 3, max: 4 })
    const curve = Pixels.input.grid("curve", { dimensions: 1 })
    const Ink = Pixels.source("Ink", {
      sksl: Pixels.sksl`half4 main(float2 p) { return half4(${colors.load}(0), 1); }`,
    })
    const Grade = Pixels.filter("Grade", {
      sksl: Pixels.sksl`half4 main(float2 p) { return layer.eval(p) * half4(${curve.load}(0), 1, 1, 1); }`,
    })
    const frame = (red: number, gain: number) =>
      frameOf(
        Scene.Group({
          ...size,
          layer: { filters: [Grade.with({ curve: Pixels.grid([gain], { cells: [1], low: [0], high: [1] }) })] },
          children: [Scene.Pixels({ ...size, ...Ink.with({ colors: Pixels.list([red, 0, 0], { size: 3 }) }) })],
        }),
      )
    const loaded = yield* Assets.load({ sources: [Ink, Grade] }, { fps: 30, width: size.width })
    const first = yield* through(directory, skia, loaded)
    const original = yield* first.canvas.rgba(frame(1, 1))
    expect(original[0]).toBe(255)
    expect(yield* first.cache.stats).toMatchObject({ stored: 1 })
    const second = yield* through(directory, skia, loaded)
    expect((yield* second.canvas.rgba(frame(1, 1)))[0]).toBe(255)
    expect((yield* second.canvas.rgba(frame(0, 1)))[0]).toBe(0)
    expect((yield* second.canvas.rgba(frame(1, 0.25)))[0]).toBeCloseTo(64, 0)
    expect(yield* second.cache.stats).toMatchObject({ hits: 1, misses: 2 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("checks a shader's input video as well as the program that samples it", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const skia = yield* Effect.service(Rasterizer).pipe(Effect.provide(Skia.layer))
    const pictureInput = Pixels.input.picture("picture")

    const mirror = Pixels.source("Mirror", {
      params: Schema.Struct({}),
      sksl: Pixels.sksl`half4 main(float2 p) { return ${pictureInput.sample}(p/canvasSize); }`,
    })
    const clip = Scene.Video({ asset: Scene.AssetId.make("clip"), time: 0.5, ...size })
    const frame = frameOf(
      Scene.Pixels({ source: mirror.name, ...size, inputs: [{ name: "picture", ...size, children: [clip] }] }),
    )
    const draw = Effect.fnUntraced(function* (shown: number) {
      const loaded = yield* Assets.load({ sources: [mirror] }, { fps: 30, width: size.width })
      const { canvas, cache } = yield* through(directory, skia, { ...loaded, videos: drawers(1, shown).videos })
      const rgba = yield* canvas.rgba(frame)
      return { red: rgba[4 * (8 * size.width + 16)], stats: yield* cache.stats }
    })
    expect(yield* draw(255)).toMatchObject({ red: 255, stats: { stored: 1 } })
    expect(yield* draw(255)).toMatchObject({ red: 255, stats: { hits: 1 } })
    expect(yield* draw(0)).toMatchObject({ red: 16, stats: { hits: 0, changed: 1 } })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("does not cache a renderer that cannot report its dependencies", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { rasterizer, drawn } = yield* counting
    const { canvas } = yield* through(directory, { prepare: rasterizer.prepare }, yield* loadedWith())
    const frame = frameOf(rect("#FF0000"))
    yield* canvas.rgba(frame)
    yield* canvas.rgba(frame)
    expect(drawn.count).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keys a frame by an image inside a pattern in a masked texture", () =>
  Effect.gen(function* () {
    const cache = yield* Reuse.make("cpu", { directory: yield* temporary })
    const pattern = Scene.Paint.Pattern({ ...size, children: [logo] })
    const masked = Scene.Group({ mask: [Scene.Rect({ fill: pattern })], children: [rect("#ffffff")] })
    const copies = Scene.Instances({
      inputs: [{ name: "badge", children: [masked] }],
      placements: [{ x: 8, y: 8, variant: "badge" }],
    })
    const frame = frameOf(Scene.Pixels({ source: "screen", inputs: [{ name: "map", ...size, children: [copies] }] }))
    const key = Effect.fnUntraced(function* (byte: number) {
      const keyOf = yield* cache.keys(yield* loadedWith([png(byte)]))
      return yield* keyOf(frame, undefined)
    })
    const first = yield* key(1)
    expect(yield* key(1)).toBe(first)
    expect(yield* key(2)).not.toBe(first)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keys a frame by its background", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const loaded = yield* loadedWith()
    const frame = frameOf(rect("#FF0000"))
    const { drawn, rasterizer } = yield* counting
    const one = yield* through(directory, rasterizer, loaded)
    yield* one.canvas.rgba(frame)
    yield* one.canvas.rgba(frame, { background: "#000000" })
    expect(drawn.count).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keeps CPU and GPU frames separate", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const loaded = yield* loadedWith()
    const frame = frameOf(rect("#FF0000"))
    const { drawn, rasterizer } = yield* counting
    const cpu = yield* through(directory, rasterizer, loaded)
    yield* cpu.canvas.rgba(frame)
    expect(yield* cpu.cache.stats).toMatchObject({ misses: 1, stored: 1 })

    const gpu = yield* through(directory, rasterizer, loaded, {}, "test device")
    yield* gpu.canvas.rgba(frame)
    expect(yield* gpu.cache.stats).toMatchObject({ hits: 0, misses: 1 })
    expect(drawn.count).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("tracks image bytes and decoded video frames first seen after the cache opened", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const render = Effect.fnUntraced(function* (shade: number, shown: number) {
      const loaded = yield* loadedWith()
      loaded.videos.clear()
      const { cache, canvas } = yield* through(directory, rasterizer, loaded)
      const image = png(shade)
      loaded.images.set(image.id, image)
      for (const [id, video] of drawers(1, shown).videos) loaded.videos.set(id, video)
      yield* canvas.rgba(frameOf(logo))
      yield* canvas.rgba(frameOf(Scene.Video({ asset: Scene.AssetId.make("clip"), time: 0, width: 8, height: 8 })))
      return yield* cache.stats
    })
    expect(yield* render(1, 1)).toMatchObject({ hits: 0, misses: 2 })
    expect(yield* render(1, 1)).toMatchObject({ hits: 2, misses: 0 })
    expect(yield* render(2, 1)).toMatchObject({ hits: 1, misses: 1 })
    expect(yield* render(2, 2)).toMatchObject({ hits: 1, misses: 1, changed: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws again the frames an image's new bytes change, under the same name, and only those", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { drawn, rasterizer } = yield* counting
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
    const { rasterizer } = yield* counting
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

it.live(
  "reads a frame with a source of pixels or a video when they give what they gave, and draws it again when not",
  () =>
    Effect.gen(function* () {
      const directory = yield* temporary
      const { drawn, rasterizer } = yield* counting
      const pixels = frameOf(Scene.Pixels({ source: "fill", params: { phase: 1 }, width: 8, height: 8 }))
      const video = frameOf(Scene.Video({ asset: Scene.AssetId.make("clip"), time: 0.5, width: 8, height: 8 }))
      const render = Effect.fnUntraced(function* (shade: number, shown: number) {
        const { cache, canvas } = yield* through(directory, rasterizer, yield* loadedWith([], drawers(shade, shown)))
        const before = drawn.count
        yield* canvas.rgba(pixels)
        yield* canvas.rgba(video)
        return { stats: yield* cache.stats, drawn: drawn.count - before }
      })
      expect(yield* render(1, 1)).toMatchObject({ drawn: 2, stats: { misses: 2, stored: 2 } })
      // The same source and video, giving the same: both read back, the source asked for again.
      expect(yield* render(1, 1)).toMatchObject({ drawn: 0, stats: { hits: 2, misses: 0 } })
      // The source, under the same name and params, now fills another shade: its frame draws again.
      expect(yield* render(2, 1)).toMatchObject({ drawn: 1, stats: { hits: 1, misses: 1, changed: 1 } })
      // The video's file changed under its name: its frame draws again.
      expect(yield* render(2, 9)).toMatchObject({ drawn: 1, stats: { hits: 1, misses: 1, changed: 1 } })
    }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws every time, and keeps not, a frame whose source draws from inputs", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { drawn, rasterizer } = yield* counting
    const screen = frameOf(
      Scene.Pixels({
        source: "fill",
        width: 8,
        height: 8,
        inputs: [{ name: "screen", width: 4, height: 4, children: [rect("#FF0000")] }],
      }),
    )
    for (const _ of [1, 2]) {
      const { cache, canvas } = yield* through(directory, rasterizer, yield* loadedWith())
      yield* canvas.rgba(screen)
      expect(yield* cache.stats).toMatchObject({ hits: 0, misses: 1, unkept: 1, stored: 0 })
    }
    expect(drawn.count).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws again a frame whose entry is corrupt, cut short or gone, and never returns its pixels", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const loaded = yield* loadedWith()
    const frame = frameOf(rect("#FF0000"))
    const first = yield* through(directory, rasterizer, loaded)
    yield* first.canvas.rgba(frame)
    yield* first.cache.stats
    const frames = path.join(directory, "frames", `v${format}`)
    const [shard] = (yield* fs.readDirectory(frames)).filter((name) => !name.startsWith("."))
    const [name] = yield* fs.readDirectory(path.join(frames, shard!))
    const file = path.join(frames, shard!, name!)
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

it.live("draws again a frame whose entry keeps its source's params or canvas damaged", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* temporary
    const { drawn, rasterizer } = yield* counting
    const loaded = yield* loadedWith()
    const frame = frameOf(Scene.Pixels({ source: "fill", params: { phase: 1 }, width: 8, height: 8 }))
    const first = yield* through(directory, rasterizer, loaded)
    yield* first.canvas.rgba(frame)
    yield* first.cache.stats
    const frames = path.join(directory, "frames", `v${format}`)
    const [shard] = (yield* fs.readDirectory(frames)).filter((name) => !name.startsWith("."))
    const [name] = yield* fs.readDirectory(path.join(frames, shard!))
    const file = path.join(frames, shard!, name!)
    // The params `{"phase":1}` become `{"phase":1x`: the trace is still JSON, the params aren't.
    const entry = Buffer.from(yield* fs.readFile(file))
    const at = entry.indexOf(String.raw`\"phase\":1}`) + String.raw`\"phase\":1`.length
    expect(at).toBeGreaterThan(20)
    entry[at] = "x".charCodeAt(0)
    yield* fs.writeFile(file, entry)
    const again = yield* through(directory, rasterizer, loaded)
    yield* again.canvas.rgba(frame)
    expect(yield* again.cache.stats).toMatchObject({ hits: 0, misses: 1, changed: 1 })
    expect(drawn.count).toBe(2)

    // A canvas no frame has, `-8` wide: the entry isn't trusted, and the frame is drawn again.
    const kept = Buffer.from(yield* fs.readFile(file))
    const traceLength = kept.readUInt32BE(16)
    const trace = kept
      .subarray(20, 20 + traceLength)
      .toString()
      .replace('"width":8', '"width":-8')
    const header = Buffer.from(kept.subarray(0, 20))
    header.writeUInt32BE(Buffer.byteLength(trace), 16)
    yield* fs.writeFile(file, Buffer.concat([header, Buffer.from(trace), kept.subarray(20 + traceLength)]))
    const wide = yield* through(directory, rasterizer, loaded)
    yield* wide.canvas.rgba(frame)
    expect(yield* wide.cache.stats).toMatchObject({ hits: 0, misses: 1, rejected: 1 })
    expect(drawn.count).toBe(3)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

/** A source that takes a while to fill, counting how many fill at once. */
const slowSource = () => {
  const filling = { now: 0, most: 0 }
  const sources = new Map<string, Pixels.Drawer>([
    [
      "fill",
      {
        fill: (canvas) =>
          Effect.gen(function* () {
            filling.now++
            filling.most = Math.max(filling.most, filling.now)
            yield* Effect.sleep(Duration.millis(10))
            canvas.rgba.fill(1)
            filling.now--
          }),
      },
    ],
  ])
  return { filling, drawn: { ...drawers(1, 1), sources } }
}

it.live("asks sources again at most as many at once as it's allowed, for frames and segments alike", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const { filling, drawn } = slowSource()
    const loaded = yield* loadedWith([], drawn)
    const frames = Array.from({ length: 8 }, (_, phase) =>
      frameOf(Scene.Pixels({ source: "fill", params: { phase }, width: 8, height: 8 })),
    )
    const first = yield* through(directory, rasterizer, loaded)
    const keyOf = yield* first.cache.keys(loaded)
    const keys = yield* Effect.forEach(frames, (frame) => keyOf(frame, undefined))
    yield* Effect.forEach(frames, (frame) => first.canvas.rgba(frame), { concurrency: "unbounded" })
    const movie = path.join(directory, "segment.mp4")
    yield* fs.writeFile(movie, new Uint8Array([1]))
    const key = yield* first.cache.segments.keyOf("encoder", keys)
    yield* first.cache.segments.keep(
      key,
      keys,
      movie,
      Array.from(keys, () => 0),
    )
    yield* first.cache.stats

    // Read back, every frame at once and the segment that holds them all: two sources at a time.
    filling.most = 0
    const again = yield* through(directory, rasterizer, loaded, { concurrency: 2 })
    yield* Effect.forEach(frames, (frame) => again.canvas.rgba(frame), { concurrency: "unbounded" })
    const found = yield* again.cache.segments.read(key, loaded, path.join(directory, "read.mp4"), frames.length)
    expect(found._tag).toBe("Reused")
    expect(yield* again.cache.stats).toMatchObject({ hits: 8, misses: 0 })
    expect(filling.most).toBe(2)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("holds back drawing while the frames waiting to be written fill their room", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const loaded = yield* loadedWith()
    // A slow disk: each write takes a while, and the most waiting at once is counted.
    const writes = { now: 0, most: 0 }
    const slow = FileSystem.FileSystem.of({
      ...fs,
      writeFile: (file, data, options) =>
        Effect.gen(function* () {
          writes.now++
          writes.most = Math.max(writes.most, writes.now)
          yield* Effect.sleep(Duration.millis(20))
          yield* fs.writeFile(file, data, options)
          writes.now--
        }),
    })
    const cache = yield* Reuse.make("cpu", { directory, concurrency: 1 }).pipe(
      Effect.provideService(FileSystem.FileSystem, slow),
    )
    const canvas = yield* cache.through(rasterizer).prepare(loaded)
    const colours = Array.from({ length: 12 }, (_, index) => `#${index.toString(16).padStart(2, "0")}0000`)
    yield* Effect.forEach(colours, (colour) => canvas.rgba(frameOf(rect(colour))), { concurrency: "unbounded" })
    expect(yield* cache.stats).toMatchObject({ misses: 12, stored: 12 })
    expect(writes.most).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keeps the entries a part of a render read, when the parent prunes after it", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const loaded = yield* loadedWith()
    const red = frameOf(rect("#FF0000"))
    const green = frameOf(rect("#00FF00"))
    const first = yield* through(directory, rasterizer, loaded)
    yield* first.canvas.rgba(red)
    yield* first.canvas.rgba(green)
    yield* first.cache.stats
    // Both written long ago, the red one first: pruned without being marked, it would go.
    const keyOf = yield* first.cache.keys(loaded)
    const fileOf = (key: string) => path.join(directory, "frames", `v${format}`, key.slice(0, 2), key)
    const redFile = fileOf(yield* keyOf(red, undefined))
    const greenFile = fileOf(yield* keyOf(green, undefined))
    yield* fs.utimes(redFile, new Date(0), new Date(0))
    yield* fs.utimes(greenFile, new Date(1000), new Date(1000))
    // A part reads the red frame and marks it used, leaving pruning to its parent.
    const part = yield* through(directory, rasterizer, loaded)
    yield* part.canvas.rgba(red)
    yield* part.cache.touch
    const all = yield* Reuse.prune({ directory })
    const kept = yield* Reuse.prune({ directory, limit: Math.ceil(all.frames.bytes / 2) })
    expect(kept.frames).toMatchObject({ entries: 1, evicted: 1 })
    const after = yield* through(directory, rasterizer, loaded)
    yield* after.canvas.rgba(red)
    expect(yield* after.cache.stats).toMatchObject({ hits: 1, misses: 0 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("draws a frame once when frames like it are asked for at the same time", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { drawn, rasterizer } = yield* counting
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
    const { rasterizer } = yield* counting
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
    expect(all.frames).toMatchObject({ entries: 4, evicted: 0 })
    const each = all.frames.bytes / 4

    // The first colour read again, after the rest were written: the others are older.
    yield* Effect.sleep(Duration.millis(20))
    const second = yield* through(directory, rasterizer, loaded, { limit: Math.ceil(each * 2) })
    yield* second.canvas.rgba(frameOf(rect("#FF0000")))
    expect((yield* second.cache.prune).frames).toMatchObject({ entries: 2, evicted: 2 })

    const third = yield* through(directory, rasterizer, loaded)
    yield* third.canvas.rgba(frameOf(rect("#FF0000")))
    yield* third.canvas.rgba(frameOf(rect("#00FF00")))
    yield* third.canvas.rgba(frameOf(rect("#0000FF")))
    expect(yield* third.cache.stats).toMatchObject({ hits: 1, misses: 2 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

// A film of two shots, the second fading in over the first, drawn by Skia.

const Card = Video.view({
  name: "Card",
  props: Schema.Struct({ text: Schema.String }),
  view: (h) => {
    const { text } = h.props
    return h.group
      .style({ fill: "#101018" })
      .children(h.label.geometry({ align: "center" }).style({ fontSize: 14, fill: "#F4F1EA" }).children(text))
  },
})

const film = ({ lead, first, second }: { readonly lead: number; readonly first: string; readonly second: string }) =>
  Film.make({
    video: { width: 64, height: 36, fps: 10 },
    defaultFont,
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
          transition: Transition.fade("0.4 seconds"),
        })
      }),
  })

/** Each frame's RGBA as `Movie.frames` draws it, through a cache in `directory` when one is given. */
const framesOf = Effect.fnUntraced(function* (revision: ReturnType<typeof film>, directory?: string) {
  const prepared = yield* Film.prepare(revision, undefined)
  const skia = yield* Effect.service(Rasterizer).pipe(Effect.provide(Skia.layer))
  const cache = directory === undefined ? undefined : yield* Reuse.make("cpu", { directory })
  const frames = yield* Movie.frames(prepared, { concurrency: 4 }).pipe(
    Stream.map(({ rgba }) => rgba),
    Stream.runCollect,
    Effect.provideService(Rasterizer, cache === undefined ? skia : cache.through(skia)),
  )
  // Their bytes, whichever kind of array Skia or the cache gave.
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

// Segments of encoded movie: cut where the frames say, kept with what their frames asked for.

it("cuts a movie where its frames say, so the cuts after an insertion fall where they did", () => {
  const keys = Array.from({ length: 400 }, (_, index) => `${(index * 2_654_435_761) % 4_294_967_296}`.padStart(8, "0"))
  const hex = keys.map((key) => Number(key).toString(16).padStart(8, "0"))
  const lengths = { min: 10, every: 20, max: 60 }
  const cuts = Reuse.cutsOf(hex, new Set([150]), lengths)
  expect(cuts[0]).toBe(0)
  expect(cuts).toContain(150)
  for (const [index, cut] of cuts.entries()) {
    const next = cuts[index + 1] ?? hex.length
    expect(next - cut).toBeLessThanOrEqual(lengths.max)
    if (next !== 150 && cut !== 150 && index + 1 < cuts.length) expect(next - cut).toBeGreaterThanOrEqual(lengths.min)
  }
  // Seven frames put in front: past the first few segments, the cuts fall on the same frames.
  const inserted = ["00000001", "00000002", "00000003", "00000004", "00000005", "00000006", "00000007"]
  const later = Reuse.cutsOf([...inserted, ...hex], new Set([157]), lengths)
  const after = cuts.filter((cut) => cut >= 200)
  expect(later.filter((cut) => cut >= 207)).toEqual(after.map((cut) => cut + 7))
})

it.live("joins a kept segment while its frames' sources give what they gave, and keeps none that can't be", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* temporary
    const scratch = yield* temporary
    const { rasterizer } = yield* counting
    const pixels = frameOf(Scene.Pixels({ source: "fill", params: { phase: 1 }, width: 8, height: 8 }))
    const plain = frameOf(rect("#FF0000"))
    const movie = path.join(scratch, "segment.mp4")
    yield* fs.writeFile(movie, new Uint8Array([1, 2, 3, 4, 5]))

    // A render draws both frames, so its cache knows what each asked for, and keeps their segment.
    const loaded = yield* loadedWith([], drawers(1, 1))
    const first = yield* through(directory, rasterizer, loaded)
    const keyOf = yield* first.cache.keys(loaded)
    const keys = [yield* keyOf(pixels, undefined), yield* keyOf(plain, undefined)]
    yield* first.canvas.rgba(pixels)
    yield* first.canvas.rgba(plain)
    const key = yield* first.cache.segments.keyOf("encoder", keys)
    yield* first.cache.segments.keep(key, keys, movie, [0x11_22_33, 0x44_55_66])
    // One with a frame this render never drew isn't kept: nothing says what that frame asked for.
    const unseen = yield* first.cache.segments.keyOf("encoder", ["unseen"])
    yield* first.cache.segments.keep(unseen, ["unseen"], movie, [0])
    expect((yield* first.cache.stats).segments).toMatchObject({ stored: 1, unkept: 1 })

    let reads = 0
    const read = Effect.fnUntraced(function* (shade: number) {
      const loaded = yield* loadedWith([], drawers(shade, 1))
      const cache = yield* Reuse.make("cpu", { directory })
      const out = path.join(scratch, `read-${reads++}.mp4`)
      const found = yield* cache.segments.read(key, loaded, out, 2)
      return { found, written: yield* fs.exists(out), stats: (yield* cache.stats).segments, out }
    })
    const again = yield* read(1)
    expect(again.found).toEqual({ _tag: "Reused", colors: [0x11_22_33, 0x44_55_66] })
    expect(Buffer.from(yield* fs.readFile(again.out))).toEqual(Buffer.from([1, 2, 3, 4, 5]))
    // The source now fills another shade: the segment isn't joined, and stays for when it gives the same.
    expect(yield* read(2)).toMatchObject({ found: { _tag: "Changed" }, written: false, stats: { changed: 1 } })

    // An entry whose movie doesn't match its digest isn't joined, and is dropped.
    const segments = path.join(directory, "segments", "v2")
    const file = path.join(segments, key.slice(0, 2), key)
    const entry = Uint8Array.from(yield* fs.readFile(file))
    entry[entry.length - 1] = 9
    yield* fs.writeFile(file, entry)
    expect(yield* read(1)).toMatchObject({ found: { _tag: "Rejected" }, written: false, stats: { rejected: 1 } })
    expect(yield* fs.exists(file)).toBe(false)
    expect((yield* read(1)).found).toEqual({ _tag: "Missing" })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keys a span by its own font bytes even when a canvas predates the first view", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const render = Effect.fnUntraced(function* (file: URL) {
      const title = Assets.font("Title", file)
      const Card = Video.view({
        name: "Card",
        reads: { time: Video.Time },
        view: (h) =>
          h.label
            .style({ fontSize: 8 })
            .children(Video.frame(h.reads.time) === 0 ? h.span.style({ font: title }).children("hi") : "default"),
      })
      const film = yield* Film.prepare(
        Film.make({
          video: { ...size, fps: 10 },
          defaultFont,
          timeline: () => Film.shot(Card, { length: "1 second" }),
        }),
      )
      const { cache, canvas } = yield* through(directory, rasterizer, film.assets)
      for (const index of [0, 1]) yield* canvas.rgba(yield* film.sceneAt(Film.FrameIndex.make(index)))
      return yield* cache.stats
    })
    expect(yield* render(mono.path)).toMatchObject({ hits: 0, misses: 2 })
    expect(
      yield* render(new URL("../../../examples/cuadro/assets/fonts/VT323-Regular.ttf", import.meta.url)),
    ).toMatchObject({ hits: 1, misses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)

it.live("keys an SVG by its local faces independently of the film's default and other logos", () =>
  Effect.gen(function* () {
    const directory = yield* temporary
    const { rasterizer } = yield* counting
    const file = `${directory}/logo.svg`
    yield* (yield* FileSystem.FileSystem).writeFileString(
      file,
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><text y="7" font-size="6">i</text></svg>',
    )
    const render = Effect.fnUntraced(function* (local: Assets.FontFile, body: Assets.FontFile) {
      const loaded = yield* Assets.load(
        { fonts: [body], images: [Assets.image("logo", file, { fonts: [local] }), Assets.image("other", file)] },
        { ...size, fps: 10 },
      )
      const { cache, canvas } = yield* through(directory, rasterizer, loaded)
      yield* canvas.rgba(frameOf(logo))
      yield* canvas.rgba(frameOf(Scene.Image({ asset: Scene.AssetId.make("other"), width: 8, height: 8 })))
      return yield* cache.stats
    })
    const wide = Assets.font(defaultFont.name, mono.path)
    expect(yield* render(wide, defaultFont)).toMatchObject({ hits: 0, misses: 2 })
    expect(yield* render(defaultFont, defaultFont)).toMatchObject({ hits: 1, misses: 1 })
    expect(yield* render(defaultFont, wide)).toMatchObject({ hits: 1, misses: 1 })
  }).pipe(Effect.scoped, Effect.provide(services)),
)
