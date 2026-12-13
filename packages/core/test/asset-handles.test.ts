import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Footage, type Scene, Video } from "corte-video"
import { mono, services, skiaOver } from "../../../tests/support.ts"

// An image or a clip is a value made once with its name and its file: loaded on first use,
// drawn by its value, and read by the timeline with `Assets.info`. A name is one file.

const wave = new URL("../../../examples/showcase/assets/wave.png", import.meta.url)
const Wave = Assets.image("Wave", wave)
const Bars = Assets.video("Bars", new URL("../../../examples/features/assets/bars.mp4", import.meta.url))
const format = { fps: 30, width: 320 }

const images = (node: Scene.Node): ReadonlyArray<Scene.Node> =>
  node._tag === "Group" ? node.children.flatMap(images) : node._tag === "Image" ? [node] : []

const ffmpeg = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
  const code = yield* spawner.exitCode(ChildProcess.make("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]))
  if (code !== 0) return yield* Effect.die(`ffmpeg exited with ${code} making a test file`)
})

describe("Asset handles", () => {
  it.effect("reads an image's size and a clip's size and length", () =>
    Effect.gen(function* () {
      const loaded = yield* Assets.load(
        { fonts: [Assets.font("Inter", inter)], images: [Wave], videos: [Bars] },
        format,
      )
      const read = Effect.provideService(Assets.Assets, loaded)
      expect(yield* read(Assets.info(Wave))).toEqual({ width: 640, height: 640 })
      const clip = yield* read(Assets.info(Bars))
      expect([clip.width, clip.height, Duration.toSeconds(clip.length)]).toEqual([480, 270, 3])
    }).pipe(Effect.provide(services)),
  )

  it.effect("reads the size of an HDR and of an EXR, light for a 3D sky", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const text = (value: string) => [...new TextEncoder().encode(value)]
      const int = (value: number) => [...new Uint8Array(Int32Array.of(value).buffer)]
      // A Radiance header names its rows first. An OpenEXR's is a list of attributes, each a name, a
      // type and a size before its value: its data window holds the corners of its pixels.
      const hdr = path.join(directory, "sky.hdr")
      yield* fs.writeFile(
        hdr,
        Uint8Array.from([
          ...text("#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 2 +X 4\n"),
          ...new Array<number>(32).fill(128),
        ]),
      )
      const exr = path.join(directory, "sky.exr")
      yield* fs.writeFile(
        exr,
        Uint8Array.from([
          0x76,
          0x2f,
          0x31,
          0x01,
          2,
          0,
          0,
          0,
          ...text("compression"),
          0,
          ...text("compression"),
          0,
          ...int(1),
          0,
          ...text("dataWindow"),
          0,
          ...text("box2i"),
          0,
          ...int(16),
          ...int(0),
          ...int(0),
          ...int(7),
          ...int(3),
          0,
        ]),
      )
      const [Hdr, Exr] = [Assets.image("SkyHdr", hdr), Assets.image("SkyExr", exr)]
      const loaded = yield* Assets.load({ fonts: [Assets.font("Inter", inter)], images: [Hdr, Exr] }, format)
      const read = Effect.provideService(Assets.Assets, loaded)
      expect(yield* read(Assets.info(Hdr))).toEqual({ width: 4, height: 2 })
      expect(yield* read(Assets.info(Exr))).toEqual({ width: 8, height: 4 })
      expect([...loaded.images.values()].map((image) => image.type)).toEqual(["image/vnd.radiance", "image/x-exr"])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("gives a clip tagged to be turned its size as it's drawn, and fails on one with no picture", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped()
      const flat = path.join(directory, "flat.mp4")
      const portrait = path.join(directory, "portrait.mp4")
      yield* ffmpeg(["-f", "lavfi", "-i", "color=c=red:s=320x240:d=0.2", "-pix_fmt", "yuv420p", flat])
      // As a phone records portrait: the picture stored on its side, tagged to be turned.
      yield* ffmpeg(["-display_rotation", "90", "-i", flat, "-c", "copy", portrait])
      const Portrait = Assets.video("Portrait", portrait)
      const loaded = yield* Assets.load({ fonts: [Assets.font("Inter", inter)], videos: [Portrait] }, format)
      const { width, height } = yield* Assets.info(Portrait).pipe(Effect.provideService(Assets.Assets, loaded))
      expect([width, height]).toEqual([240, 320])

      const Voice = Assets.video("Voice", new URL("./fixtures/brief.flac", import.meta.url))
      const silent = yield* Effect.flip(Assets.load({ fonts: [Assets.font("Inter", inter)], videos: [Voice] }, format))
      expect(silent.reason).toMatchObject({ _tag: "NoFramesError", asset: "Voice" })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("lays a picture out by its size, read in the timeline and given as props", () =>
    Effect.gen(function* () {
      const Picture = Video.view({
        name: "Picture",
        props: Assets.ImageInfo,
        view: (h) => {
          const { width, height } = h.props
          return h.image.source(Wave).geometry({ at: { x: 0, y: 0 }, width: width / 8, height: height / 8 })
        },
      })
      const film = Film.make({
        video: { width: 80, height: 80, fps: 10 },
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Film.shot(
            Picture,
            Effect.gen(function* () {
              const size = yield* Assets.info(Wave)
              yield* Effect.sleep("1 second")
              return size
            }),
          ),
      })
      const { sceneAt } = yield* Film.prepare(film)
      const scene = yield* sceneAt(Film.FrameIndex.make(0))
      expect(images(scene.root)).toMatchObject([{ _tag: "Image", asset: "Wave", width: 80, height: 80 }])
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("loads one file under one name, however many values name it, and refuses another", () =>
    Effect.gen(function* () {
      // The same file made twice, as a module that makes it again might: one file.
      const Again = Assets.image("Wave", wave)
      const twice = yield* Assets.load({ fonts: [Assets.font("Inter", inter)], images: [Wave, Wave, Again] }, format)
      expect(twice.images.size).toBe(1)
      expect(yield* Assets.info(Again).pipe(Effect.provideService(Assets.Assets, twice))).toEqual({
        width: 640,
        height: 640,
      })
      const Other = Assets.image("Wave", new URL("./fixtures/brief.flac", import.meta.url))
      const taken = yield* Effect.flip(
        Assets.load({ fonts: [Assets.font("Inter", inter)], images: [Wave, Other] }, format),
      )
      expect(taken.reason).toMatchObject({ _tag: "AssetNameTakenError", key: "Wave", first: "image", second: "image" })
      const Across = Assets.video("Wave", new URL("../../../examples/features/assets/bars.mp4", import.meta.url))
      const both = yield* Effect.flip(
        Assets.load({ fonts: [Assets.font("Inter", inter)], images: [Wave], videos: [Across] }, format),
      )
      expect(both.reason).toMatchObject({ _tag: "AssetNameTakenError", key: "Wave", first: "image", second: "video" })
    }).pipe(Effect.provide(services)),
  )

  it.effect("fails to read a file the assets don't declare, or another file under a name they do", () =>
    Effect.gen(function* () {
      const loaded = yield* Assets.load({ fonts: [Assets.font("Inter", inter)], images: [Wave] }, format)
      const read = Effect.provideService(Assets.Assets, loaded)
      const literal = yield* Effect.flip(read(Assets.info(Assets.image("Wave", wave.href))))
      expect(literal).toMatchObject({ _tag: "UndeclaredAssetError", asset: "Wave" })
      expect(literal.message).not.toContain("SVG fonts")
      const missing = yield* Effect.flip(read(Assets.info(Bars)))
      expect(missing).toMatchObject({ _tag: "UndeclaredAssetError", kind: "video", asset: "Bars" })
      expect(missing.message).toBe(
        `The video file "Bars" is missing: include it in assets.videos when calling Assets.load`,
      )
      const Other = Assets.image("Wave", new URL("../../../tests/fixtures/other.png", import.meta.url))
      const other = yield* Effect.flip(read(Assets.info(Other)))
      expect(other).toMatchObject({
        _tag: "UndeclaredAssetError",
        kind: "image",
        asset: "Wave",
        file: Other.file.toString(),
        declared: wave.href,
      })
      expect(other.message).toBe(
        `"Wave" names ${wave.href} in this preparation, not ${String(Other.file)}: give each file its own name, made once as a value`,
      )
    }).pipe(Effect.provide(services)),
  )

  // A view keeps the file it draws, not its name alone: the frame is drawn from the name, so a name
  // alone would draw whichever file the film holds under it.
  const moon = new URL("../../../examples/cuadro/assets/moon.jpg", import.meta.url)
  const valley = new URL("../../../examples/cuadro/assets/valley.jpg", import.meta.url)
  const Moon = Assets.image("Card", moon)
  const Valley = Assets.image("Card", valley)
  const gallop = new URL("../../../examples/cuadro/assets/gallop.mp4", import.meta.url)
  const Gallop = Assets.video("Bars", gallop)

  const box = { at: { x: 0, y: 0 }, width: 40, height: 40 }
  const drawing = (file: Assets.ImageFile | Assets.VideoFile, name = "Card") =>
    Video.view({
      name,
      view: (h) =>
        Assets.isImageFile(file) ? h.image.source(file).geometry(box) : h.video.source(file).time(0).geometry(box),
    })
  const firstFrame = <E, R>(
    first: Assets.ImageFile | Assets.VideoFile | undefined,
    timeline: () => Effect.Effect<void, E, R>,
  ) =>
    Effect.gen(function* () {
      const film = Film.make({
        video: { width: 40, height: 40, fps: 10 },
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Effect.gen(function* () {
            if (first !== undefined) yield* Assets.info(first)
            yield* timeline()
          }),
      })
      const { sceneAt } = yield* Film.prepare(film)
      return yield* sceneAt(Film.FrameIndex.make(0))
    }).pipe(Effect.scoped)
  const shows = (file: Assets.ImageFile | Assets.VideoFile) => () => Film.shot(drawing(file), Effect.sleep("1 second"))

  it.effect("releases the discovery pass even inside an uninterruptible region", () =>
    Effect.gen(function* () {
      let released = 0
      yield* firstFrame(undefined, () =>
        Effect.gen(function* () {
          yield* Assets.info(Wave).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                released++
              }),
            ),
            Effect.uninterruptible,
          )
          yield* shows(Wave)()
        }),
      )
      expect(released).toBe(2)
    }).pipe(Effect.provide(services)),
  )

  it.effect("stops changing file requests but allows a long sequence of stable reads", () =>
    Effect.gen(function* () {
      const changing = yield* Effect.flip(
        firstFrame(undefined, () =>
          Effect.gen(function* () {
            const assets = yield* Assets.Assets
            // A finite backstop keeps a regression from hanging the suite.
            if (assets.images.size < 20) yield* Assets.info(Assets.image("Card" + assets.images.size, wave))
            yield* shows(Wave)()
          }),
        ),
      )
      expect(changing).toMatchObject({ _tag: "LayoutError", reason: { _tag: "InvalidValueError" } })
      expect(changing.message).toContain("keeps requesting new files")
      yield* firstFrame(undefined, () =>
        Effect.gen(function* () {
          for (let i = 0; i < 12; i++) yield* Assets.info(Assets.image("Card" + i, wave))
          yield* shows(Wave)()
        }),
      )
    }).pipe(Effect.provide(services)),
  )

  it.effect("passes files from a timeline to a reusable view and preserves paths and URLs", () =>
    Effect.gen(function* () {
      const Pair = Video.view({
        name: "Pair",
        props: Schema.Struct({ image: Assets.ImageFile, video: Assets.VideoFile }),
        view: (h) =>
          h.group(h.image.source(h.props.image).geometry(box), h.video.source(h.props.video).time(0).geometry(box)),
      })
      const scene = yield* firstFrame(undefined, () =>
        Film.shot(Pair, Effect.succeed({ image: Moon, video: Bars }), { length: "1 second" }),
      )
      expect(images(scene.root)).toMatchObject([{ asset: "Card" }])
      expect(JSON.stringify(scene.root)).toContain('"asset":"Bars"')
      const codec = Schema.toCodecJson(Assets.ImageFile)
      const again = (value: Assets.ImageFile) => Schema.decodeEffect(codec)(Schema.encodeSync(codec)(value))
      expect((yield* again(Moon)).file).toBeInstanceOf(URL)
      expect((yield* again(Assets.image("Path", moon.href))).file).toBe(moon.href)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it("rejects file lists even in saved settings, while raw scenes can still load them", () => {
    const video = { width: 40, height: 40, fps: 10 }
    const timeline = shows(Wave)
    const images = { fonts: [], images: [Wave] }
    const videos = { fonts: [], videos: [Bars] }
    // @ts-expect-error Films load images from the view or timeline.
    Film.make({ video, timeline, assets: images })
    // @ts-expect-error Films load videos from the view or timeline.
    Film.make({ video, timeline, assets: videos })
    const filmFonts = { defaultFont: Assets.font("Title", inter), fallbackFonts: [] }
    // @ts-expect-error raw scenes take their list in fonts, including the default
    const misplaced = Assets.load({ images: [Wave], ...filmFonts }, video)
    expect(Effect.isEffect(misplaced)).toBe(true)
    expect(Assets.image("Logo", "logo.svg", { fonts: [] }).fonts).toBeUndefined()
    const obsolete = { video, timeline, fonts: [Assets.font("Title", inter)] }
    // @ts-expect-error Film.make takes a single default and an ordered fallback list.
    Film.make(obsolete)
    // @ts-expect-error a list is not a default face
    Film.make({ video, timeline, defaultFont: obsolete.fonts })
    const saved = { video, timeline, assets: { fonts: [Assets.font("Title", inter)], sounds: [] } }
    // @ts-expect-error Use fonts for the fallback stack and play sound files directly.
    Film.make(saved)
    expect(Assets.load(images, video)).toBeDefined()
    expect(Assets.load(videos, video)).toBeDefined()
  })

  it.effect("reports an unreadable file when the timeline or a view first asks for it", () =>
    Effect.gen(function* () {
      const missing = Assets.image("Missing", new URL("./fixtures/no-such-image.png", import.meta.url))
      const failure = { _tag: "AssetError", reason: { _tag: "AssetUnreadableError", asset: "Missing" } }
      expect(yield* Effect.flip(firstFrame(missing, shows(Wave)))).toMatchObject(failure)
      expect(yield* Effect.flip(firstFrame(undefined, shows(missing)))).toMatchObject({
        _tag: "SceneTreeError",
        reason: failure,
      })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("draws a late frame first on an already prepared canvas and can seek back", () =>
    Effect.gen(function* () {
      const picture = Video.view({
        name: "Picture",
        reads: { time: Video.Time },
        view: (h) =>
          Video.frame(h.reads.time) < 5
            ? h.image.source(Moon).geometry(box)
            : h.video.source(Bars).time(0).geometry(box),
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { width: 40, height: 40, fps: 10 },
          defaultFont: Assets.font("Inter", inter),
          timeline: () => Film.shot(picture, { length: "1 second" }),
        }),
      )
      const { look } = yield* skiaOver(prepared.assets)
      const draw = Effect.fnUntraced(function* (index: number) {
        const frame = yield* prepared.sceneAt(Film.FrameIndex.make(index))
        return (yield* look(frame)).pixels
      })
      expect(prepared.assets.videos.size).toBe(0)
      const late = yield* draw(7)
      expect(prepared.assets.videos.size).toBe(1)
      expect(prepared.assets.images.size).toBe(0)
      const early = yield* draw(0)
      expect(prepared.assets.images.size).toBe(1)
      expect(early).not.toEqual(late)
      expect(yield* draw(7)).toEqual(late)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("shares a file across concurrent frames and reports the conflicting view on a later frame", () =>
    Effect.gen(function* () {
      const picture = Video.view({
        name: "Changing",
        reads: { time: Video.Time },
        view: (h) =>
          h.image.source(Assets.image("Card", Video.frame(h.reads.time) === 0 ? valley : moon)).geometry(box),
      })
      const prepared = yield* Film.prepare(
        Film.make({
          video: { width: 40, height: 40, fps: 10 },
          defaultFont: Assets.font("Inter", inter),
          timeline: () => Film.shot(picture, { length: "1 second" }),
        }),
      )
      yield* Effect.forEach([7, 3, 8], (index) => prepared.sceneAt(Film.FrameIndex.make(index)), {
        concurrency: "unbounded",
      })
      expect(prepared.assets.images.size).toBe(1)
      const error = yield* Effect.flip(prepared.sceneAt(Film.FrameIndex.make(0)))
      expect(error).toMatchObject({ reason: { view: "Changing", file: valley.href, declared: moon.href } })
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("reads several files in the timeline, including in a nest, without advancing film time", () =>
    Effect.gen(function* () {
      const film = Film.make({
        video: { width: 40, height: 40, fps: 10 },
        defaultFont: Assets.font("Inter", inter),
        timeline: () =>
          Effect.gen(function* () {
            const { width } = yield* Assets.info(Wave)
            yield* Film.nest(
              "nested",
              Effect.gen(function* () {
                const { length } = yield* Assets.info(Bars)
                yield* Film.shot(drawing(Bars, "Screen"), { length })
              }),
              { size: { width, height: 40 } },
            )
            yield* Film.shot(drawing(Wave), { length: "1 second" })
          }),
      })
      const prepared = yield* Film.prepare(film)
      expect(prepared.video.durationInFrames).toBe(10)
      expect(prepared.assets.images.size).toBe(1)
      expect(prepared.assets.videos.size).toBe(1)
    }).pipe(Effect.scoped, Effect.provide(services)),
  )

  it.effect("refuses a view that draws another file under a name the film's assets hold", () =>
    Effect.gen(function* () {
      const image = yield* Effect.flip(firstFrame(Moon, shows(Valley)))
      expect(image).toMatchObject({
        _tag: "SceneTreeError",
        reason: {
          _tag: "UndeclaredAssetError",
          kind: "image",
          asset: "Card",
          file: valley.href,
          declared: moon.href,
          view: "Card",
        },
      })
      expect(image.message).toBe(
        `The view "Card" draws ${valley.href} as "Card", which names ${moon.href} in this preparation: give each file its own name, made once as a value`,
      )
      const video = yield* Effect.flip(firstFrame(Bars, shows(Gallop)))
      expect(video).toMatchObject({
        _tag: "SceneTreeError",
        reason: {
          _tag: "UndeclaredAssetError",
          kind: "video",
          asset: "Bars",
          file: gallop.href,
          declared: String(Bars.file),
          view: "Card",
        },
      })
    }).pipe(Effect.provide(services)),
  )

  it.effect("names the view that draws the conflicting file and loads a new file at first use", () =>
    Effect.gen(function* () {
      // The view that draws the file is the one named, not the one that holds it.
      const Card = drawing(Valley)
      const Wall = Video.view({ name: "Wall", view: (h) => h.group(Card(h, {})) })
      const inside = yield* Effect.flip(firstFrame(Moon, () => Film.shot(Wall, Effect.sleep("1 second"))))
      expect(inside).toMatchObject({ reason: { _tag: "UndeclaredAssetError", view: "Card" } })
      const drawn = yield* firstFrame(undefined, shows(Wave))
      expect(images(drawn.root)).toMatchObject([{ _tag: "Image", asset: "Wave" }])
    }).pipe(Effect.provide(services)),
  )

  it.effect("checks the file a video draws last: a clip after a source draws the clip's", () =>
    Effect.gen(function* () {
      // Another file under the name, then a clip of the declared one: the clip is what's drawn.
      const Clipped = Video.view({
        name: "Clipped",
        props: Schema.Struct({ clip: Footage.Clip }),
        reads: { time: Video.Time },
        view: (h) => h.video.source(Gallop).time(0).clip(h.props.clip, h.reads.time).geometry(box),
      })
      const scene = yield* firstFrame(undefined, () =>
        Film.shot(
          Clipped,
          Effect.gen(function* () {
            const playing = yield* Footage.play(Bars, { length: "1 second" })
            yield* Film.until(playing.end)
            return { clip: playing }
          }),
        ),
      )
      expect(JSON.stringify(scene.root)).toContain('"asset":"Bars"')
    }).pipe(Effect.provide(services)),
  )

  it.effect("draws each film's own file under a name two films share", () =>
    Effect.gen(function* () {
      // The same file made again is the same file, and each film holds its own under the name.
      const AgainMoon = Assets.image("Card", moon)
      const first = yield* firstFrame(Moon, shows(AgainMoon))
      const second = yield* firstFrame(Valley, shows(Valley))
      expect(images(first.root)).toMatchObject([{ _tag: "Image", asset: "Card" }])
      expect(images(second.root)).toMatchObject([{ _tag: "Image", asset: "Card" }])
    }).pipe(Effect.provide(services)),
  )
})

it.effect("keeps SVG aliases local across props, timeline reads and direct seeks", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const directory = yield* fs.makeTempDirectoryScoped()
    const file = `${directory}/logo.svg`
    yield* fs.writeFileString(
      file,
      '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80"><text x="10" y="55" fill="white" font-family="Brand" font-size="40">iiiiiiii</text></svg>',
    )
    const logo = (name: string, source: URL) => Assets.image(name, file, { fonts: [Assets.font("Brand", source)] })
    const Card = Video.view({
      name: "Card",
      props: Schema.Struct({ image: Assets.ImageFile }),
      reads: { time: Video.Time },
      view: (h) => {
        const frame = Video.frame(h.reads.time)
        return h.image
          .source(frame === 0 ? h.props.image : logo(frame === 1 ? "Wide" : "Narrow", mono.path))
          .geometry({ width: 320, height: 80 })
      },
    })
    const film = yield* Film.prepare(
      Film.make({
        video: { width: 320, height: 80, fps: 10 },
        defaultFont: Assets.font("Brand", inter),
        timeline: () =>
          Film.shot(
            Card,
            Effect.gen(function* () {
              const image = logo("Narrow", inter)
              expect(yield* Assets.info(image)).toEqual({ width: 320, height: 80 })
              return { image }
            }),
            { length: "1 second" },
          ),
      }),
    )
    const { look } = yield* skiaOver(film.assets)
    const columns = Effect.fnUntraced(function* (index: number) {
      return (yield* look(yield* film.sceneAt(Film.FrameIndex.make(index)))).inkColumns()
    })
    const wide = yield* columns(1)
    const narrow = yield* columns(0)
    expect(narrow.at(-1)).toBeGreaterThan(40)
    expect(wide.at(-1)).toBeGreaterThan((narrow.at(-1) ?? 0) + 60)
    expect(film.assets.files.map((face) => face.face.family)).toEqual(["Inter"])
    const conflict = yield* Effect.flip(film.sceneAt(Film.FrameIndex.make(2)))
    expect(conflict.message).toContain("different SVG fonts")
    const wrong = yield* Effect.flip(
      Assets.info(logo("Narrow", mono.path)).pipe(Effect.provideService(Assets.Assets, film.assets)),
    )
    expect(wrong.message).toContain("different SVG fonts")
  }).pipe(Effect.scoped, Effect.provide(services)),
)
