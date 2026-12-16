import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Effect, FileSystem, Path } from "effect"
import { FetchHttpClient } from "effect/http"
import { Skia } from "corte-video"
import * as Match from "./match.ts"
import { fixturePath, readFixture } from "./source.ts"
import * as Stage from "./stage.ts"

// Draws the fixture's key moments to PNGs, without a window: to look at the picture, and to time
// a frame on its own. `bun examples/live/stills.ts` writes them to examples/live/out.

const moments = [2, 9, 14.5, 15.4, 18, 22, 27, 31, 36] as const

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const directory = path.join(import.meta.dirname, "out")
  yield* fs.makeDirectory(directory, { recursive: true })
  const fixture = yield* readFixture(fixturePath)
  const stage = yield* Stage.open
  for (const time of moments) {
    const props = Stage.propsAt(fixture, Match.at(fixture, time))
    const file = path.join(directory, `t${time.toFixed(1).padStart(5, "0")}.png`)
    yield* fs.writeFile(file, yield* stage.png(props))
    const { timing } = yield* stage.draw(props)
    yield* Console.log(`${file}  capture ${timing.capture.toFixed(1)} ms, raster ${timing.raster.toFixed(1)} ms`)
  }
}).pipe(Effect.scoped, Effect.provide(Skia.layerGpu), Effect.provide([BunServices.layer, FetchHttpClient.layer]))

BunRuntime.runMain(main)
