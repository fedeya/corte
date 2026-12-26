import { readFloatTexture } from "@corte/assets/internal/media"
import { expect, it } from "@effect/vitest"
import { Effect, FileSystem, Path } from "effect"
import { openExr } from "../../../tests/exr.ts"
import { services } from "../../../tests/support.ts"

// A picture of floats is read as its file holds it: below 0, past 1, in 16 bits and 32, with an
// alpha and without. Each value is one both sizes hold exactly.
const red = [-0.25, 0.1875, 1, 4, 1024, 65_504, 2 ** -10, 0]
const share = { R: 1, G: 0.5, B: 0.25, Y: 1, A: 0.5 }
const [width, height] = [red.length, red.length / 2]

for (const bits of [16, 32] as const) {
  for (const channels of [["R", "G", "B"], ["R", "G", "B", "A"], ["Y"], ["Y", "A"]] as const) {
    it.effect(`keeps the light a ${bits}-bit EXR of ${channels.join("")} holds`, () =>
      Effect.scoped(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const file = (yield* Path.Path).join(yield* fs.makeTempDirectoryScoped({ prefix: "corte-exr-" }), "light.exr")
          // Each row is twice the one above it, so rows and channels can't be taken for one another.
          const light = (channel: keyof typeof share, x: number, y: number) =>
            channel === "A" ? share.A : ((red[x] ?? 0) * share[channel]) / 2 ** (height - 1 - y)
          yield* fs.writeFile(file, openExr({ width, height, bits }, channels, light))
          const read = yield* readFloatTexture(file)
          const names = channels[0] === "Y" ? (["Y", "Y", "Y"] as const) : (["R", "G", "B"] as const)
          const held = Array.from({ length: height }, (_, y) =>
            red.flatMap((_, x) => names.map((channel) => light(channel, x, y))),
          ).flat()
          expect({ ...read, rgb: [...read.rgb] }).toEqual({ width, height, codec: "exr", rgb: held })
        }),
      ).pipe(Effect.provide(services)),
    )
  }
}
