import { BunRuntime, BunServices } from "@effect/platform-bun"
import { Console, Duration, Effect, Path } from "effect"
import { CliError, Command, Flag } from "effect/cli"
import { Composition, Movie, Pixels, Resvg, Skia, Speech } from "corte"
import corten from "./Corten.ts"
import everyCut from "./EveryCut.ts"
import everyCutVertical from "./EveryCutVertical.ts"
import finalFinal from "./FinalFinal.ts"
import launch from "./Launch.ts"
import mano from "./Mano.ts"
import trama from "./Trama.ts"
import { output as cortenOutput } from "./corten-timeline.ts"
import { output as everyCutOutput } from "./cuts-timeline.ts"
import { output as finalOutput } from "./final-final-timeline.ts"
import { output as manoOutput } from "./mano-timeline.ts"
import { output as tramaOutput } from "./trama-timeline.ts"

const backend = Flag.Literals("backend", ["resvg", "skia-cpu"]).pipe(
  Flag.withDescription("Rasterizer for the picture track"),
  Flag.withDefault("resvg"),
)

const cut = Flag.Literals("cut", [
  "escaped",
  "final-final",
  "corten",
  "every-cut",
  "every-cut-vertical",
  "trama",
  "mano",
]).pipe(Flag.withDescription("Launch trailer cut"), Flag.withDefault("escaped"))

const cuts: Record<
  "escaped" | "final-final" | "corten" | "every-cut" | "every-cut-vertical" | "trama" | "mano",
  {
    readonly composition: Composition.Composition<unknown, Pixels.Gpu>
    readonly output: string
    readonly title: string
  }
> = {
  escaped: { composition: launch, output: "out/launch/se-nos-escapo.mp4", title: "Se nos escapó un MP4 | corte" },
  "final-final": { composition: finalFinal, output: finalOutput, title: "FINAL_FINAL | corte" },
  corten: { composition: corten, output: cortenOutput, title: "¡Corten! | corte" },
  "every-cut": { composition: everyCut, output: everyCutOutput, title: "Every Cut | corte" },
  "every-cut-vertical": {
    composition: everyCutVertical,
    output: everyCutOutput.replace(".mp4", "-vertical.mp4"),
    title: "Every Cut (vertical) | corte",
  },
  trama: { composition: trama, output: tramaOutput, title: "Trama | corte" },
  mano: { composition: mano, output: manoOutput, title: "Mano | corte" },
}

const render = Command.make(
  "launch",
  { backend, cut },
  Effect.fn("Launch.render")(
    function* ({ backend, cut }) {
      const path = yield* Path.Path
      const { composition, output: destination, title } = cuts[cut]
      const output = path.resolve(destination)
      const prepared = yield* Composition.prepare(composition, undefined)
      const { wallMs } = yield* Movie.render({
        prepared,
        output,
        title,
        onProgress: (frame, total) =>
          frame % prepared.video.fps === 0 || frame === total
            ? Console.error(`Rendered ${frame}/${total} frames`)
            : Effect.void,
      }).pipe(Effect.provide([backend === "skia-cpu" ? Skia.layer : Resvg.layer, Movie.Encoder.layer]))
      yield* Console.log(`Rendered in ${Duration.format(Duration.millis(wallMs))} with ${backend}`)
      yield* Console.log(`Wrote ${output}`)
    },
    Effect.scoped,
    Effect.mapError((cause) => new CliError.UserError({ cause })),
  ),
)

BunRuntime.runMain(
  Command.run(render, { version: "0.0.0" }).pipe(
    Effect.provide([Speech.layer(), Pixels.Gpu.layer]),
    Effect.provide(BunServices.layer),
  ),
)
