import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, FileSystem, Path, Schema } from "effect"
import { ChildProcess, ChildProcessSpawner } from "effect/process"
import { inter } from "../../../examples/hello-video/settings.ts"
import { Assets, Film, Footage, type Scene, Video } from "corte-video"
import { services } from "../../../tests/support.ts"

// An image or a clip is a value made once with its name and its file: declared in the assets,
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
        assets: { fonts: [Assets.font("Inter", inter)], images: [Wave] },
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
      const missing = yield* Effect.flip(read(Assets.info(Bars)))
      expect(missing).toMatchObject({ _tag: "UndeclaredAssetError", kind: "video", asset: "Bars" })
      expect(missing.message).toBe(`The video file "Bars" isn't in the film's assets: declare it in assets.videos`)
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
        `"Wave" names ${wave.href} in assets.images, not ${String(Other.file)}: give each file its own name, made once as a value`,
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
  const drawing = (file: Assets.ImageFile | Assets.VideoFile) =>
    Video.view({
      name: "Card",
      view: (h) =>
        Assets.isImageFile(file) ? h.image.source(file).geometry(box) : h.video.source(file).time(0).geometry(box),
    })
  const firstFrame = <E, R>(
    assets: Pick<Assets.Options, "images" | "videos">,
    timeline: () => Effect.Effect<void, E, R>,
  ) =>
    Effect.gen(function* () {
      const film = Film.make({
        video: { width: 40, height: 40, fps: 10 },
        assets: { fonts: [Assets.font("Inter", inter)], ...assets },
        timeline,
      })
      const { sceneAt } = yield* Film.prepare(film)
      return yield* sceneAt(Film.FrameIndex.make(0))
    }).pipe(Effect.scoped)
  const shows = (file: Assets.ImageFile | Assets.VideoFile) => () => Film.shot(drawing(file), Effect.sleep("1 second"))

  it.effect("refuses a view that draws another file under a name the film's assets hold", () =>
    Effect.gen(function* () {
      const image = yield* Effect.flip(firstFrame({ images: [Moon] }, shows(Valley)))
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
        `The view "Card" draws ${valley.href} as "Card", which names ${moon.href} in assets.images: give each file its own name, made once as a value`,
      )
      const video = yield* Effect.flip(firstFrame({ videos: [Bars] }, shows(Gallop)))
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

  it.effect("names the view that draws the file, and leaves one the assets don't hold to the frame's draw", () =>
    Effect.gen(function* () {
      // The view that draws the file is the one named, not the one that holds it.
      const Card = drawing(Valley)
      const Wall = Video.view({ name: "Wall", view: (h) => h.group(Card(h, {})) })
      const inside = yield* Effect.flip(firstFrame({ images: [Moon] }, () => Film.shot(Wall, Effect.sleep("1 second"))))
      expect(inside).toMatchObject({ reason: { _tag: "UndeclaredAssetError", view: "Card" } })
      // A name the assets don't hold has no other file to draw: the frame is built, its draw fails
      // with `MissingAsset`, and `corte check` lists it with every other missing name.
      const missing = yield* firstFrame({}, shows(Wave))
      expect(images(missing.root)).toMatchObject([{ _tag: "Image", asset: "Wave" }])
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
      const scene = yield* firstFrame({ videos: [Bars] }, () =>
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
      const first = yield* firstFrame({ images: [Moon] }, shows(AgainMoon))
      const second = yield* firstFrame({ images: [Valley] }, shows(Valley))
      expect(images(first.root)).toMatchObject([{ _tag: "Image", asset: "Card" }])
      expect(images(second.root)).toMatchObject([{ _tag: "Image", asset: "Card" }])
    }).pipe(Effect.provide(services)),
  )
})
