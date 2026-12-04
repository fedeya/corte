import { BunServices } from "@effect/platform-bun"
import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Schema } from "effect"
import { inter } from "../examples/hello-video/settings.ts"
import { Assets, Composition, Film, type Scene, Video } from "corte"

// An image, a clip or a sound is a value made once with its name and its file: declared in the
// assets, drawn or played by its value, and read by the timeline with `Assets.info`.

const Wave = Assets.image("wave", new URL("../examples/showcase/assets/wave.png", import.meta.url))
const Bars = Assets.video("bars", new URL("../examples/features/assets/bars.mp4", import.meta.url))
const Brief = Assets.sound("Brief", new URL("./fixtures/brief.flac", import.meta.url))
const format = { fps: 30, width: 320 }

const images = (node: Scene.Node): ReadonlyArray<Scene.Node> =>
  node.kind === "group" ? node.children.flatMap(images) : node.kind === "image" ? [node] : []

describe("Asset handles", () => {
  it.effect("reads an image's size, a clip's size and length, and a sound's length", () =>
    Effect.gen(function* () {
      const loaded = yield* Assets.load(
        { fonts: { Inter: inter }, images: [Wave], videos: [Bars], sounds: [Brief] },
        format,
      )
      const read = Effect.provideService(Assets.Assets, loaded)
      expect(yield* read(Assets.info(Wave))).toEqual({ width: 640, height: 640 })
      const clip = yield* read(Assets.info(Bars))
      expect([clip.width, clip.height, Duration.toSeconds(clip.duration)]).toEqual([480, 270, 3])
      const sound = yield* read(Assets.info(Brief))
      expect([sound.sampleRate, sound.channels, Duration.toSeconds(sound.duration)]).toEqual([48_000, 1, 1.728])
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("lays a picture out by its size, read in the timeline", () =>
    Effect.gen(function* () {
      const Picture = Video.view({
        name: "Picture",
        props: Schema.Struct({ width: Schema.Finite, height: Schema.Finite }),
        view: (h, { width, height }) =>
          h.image.source(Wave).geometry({ x: 0, y: 0, width: width / 8, height: height / 8 }),
      })
      const film = Film.composition({
        video: { width: 80, height: 80, fps: 10 },
        assets: { fonts: { Inter: inter }, images: [Wave] },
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
      const { sceneAt } = yield* Composition.prepare(film)
      const scene = yield* sceneAt(Composition.FrameIndex.make(0))
      expect(images(scene.root)).toMatchObject([{ kind: "image", paint: { asset: "wave", width: 80, height: 80 } }])
    }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  )

  it.effect("loads a file declared twice once, and refuses another file under its name", () =>
    Effect.gen(function* () {
      const twice = yield* Assets.load({ fonts: { Inter: inter }, images: [Wave, Wave] }, format)
      expect(twice.images.size).toBe(1)
      const Other = Assets.image("wave", new URL("./fixtures/brief.flac", import.meta.url))
      const taken = yield* Effect.flip(Assets.load({ fonts: { Inter: inter }, images: [Wave, Other] }, format))
      expect(taken.reason).toMatchObject({ _tag: "AssetNameTakenError", key: "wave", first: "image", second: "image" })
      const Across = Assets.video("wave", new URL("../examples/features/assets/bars.mp4", import.meta.url))
      const both = yield* Effect.flip(
        Assets.load({ fonts: { Inter: inter }, images: [Wave], videos: [Across] }, format),
      )
      expect(both.reason).toMatchObject({ _tag: "AssetNameTakenError", key: "wave", first: "image", second: "video" })
    }).pipe(Effect.provide(BunServices.layer)),
  )

  it.effect("fails to read a file the assets don't declare, or one another file's name takes", () =>
    Effect.gen(function* () {
      const loaded = yield* Assets.load({ fonts: { Inter: inter }, images: [Wave] }, format)
      const read = Effect.provideService(Assets.Assets, loaded)
      const missing = yield* Effect.flip(read(Assets.info(Bars)))
      expect(missing).toMatchObject({ _tag: "UndeclaredAssetError", kind: "video", asset: "bars", other: false })
      expect(missing.message).toBe(
        `The video file "bars" isn't in the composition's assets: declare it in assets.videos`,
      )
      const Copy = Assets.image("wave", new URL("../examples/showcase/assets/wave.png", import.meta.url))
      const other = yield* Effect.flip(read(Assets.info(Copy)))
      expect(other).toMatchObject({ _tag: "UndeclaredAssetError", kind: "image", asset: "wave", other: true })
      expect(other.message).toBe(
        `"wave" names another image file in assets.images: make each file once, as a value, and declare that one`,
      )
    }).pipe(Effect.provide(BunServices.layer)),
  )
})
