import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path } from "effect"
import { FetchHttpClient } from "effect/http"
import { Assets, type Scene, Skia, VideoUI } from "corte-video"
import { Rasterizer } from "corte-video/Rasterizer"
import { Intro, IntroFrame, IntroMessage, prepareIntro, video } from "./Intro.ts"
import { assets, title } from "./settings.ts"

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const loaded = yield* Assets.load(assets, video)
  const canvas = yield* (yield* Rasterizer).prepare(loaded)
  const { initialProps, propsAt } = yield* prepareIntro({ title, titleEdits: [] })
  const directory = path.resolve("out")
  yield* fs.makeDirectory(directory, { recursive: true })

  const write = Effect.fn("Demo.writeFrame")(function* (name: string, scene: Scene.Frame) {
    yield* fs.writeFileString(path.join(directory, `${name}.svg`), yield* canvas.svg(scene))
    yield* fs.writeFile(path.join(directory, `${name}.png`), yield* canvas.png(scene))
    yield* Console.log(`out/${name}.svg · out/${name}.png`)
  })

  for (const number of [29, 0, 15]) {
    const frame = IntroFrame.make(number)
    const { scene } = yield* VideoUI.prerender(Intro, propsAt(frame), video)
    yield* write(`frame-${String(frame).padStart(2, "0")}`, scene)
  }

  const preview = yield* VideoUI.mount(Intro, initialProps, video)
  const { scene } = yield* preview.capture({
    props: { ...initialProps, frame: IntroFrame.make(15) },
    messages: [IntroMessage.UpdatedTitle({ title: "Live title edit" })],
  })
  yield* write("preview-edited-15", scene)
}).pipe(Effect.scoped, Effect.provide(Skia.layer), Effect.provide([BunServices.layer, FetchHttpClient.layer]))

BunRuntime.runMain(main)
