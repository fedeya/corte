import { BunRuntime } from "@effect/platform-bun"
import { Console, Duration, Effect } from "effect"
import type { Schema } from "effect"
import { Scene, VideoUI } from "corte"
import type { Replay } from "corte"
import { Intro, IntroFrame, direct, prepareIntro, video } from "./Intro.ts"
import { title } from "./settings.ts"

const rounds = 5
const frames = Array.from({ length: video.durationInFrames * 10 }, (_, index) =>
  IntroFrame.make((index * 13) % video.durationInFrames),
)

const main = Effect.gen(function* () {
  const intro = yield* prepareIntro({ title, titleEdits: [] })
  const preview = yield* VideoUI.mount(Intro, intro.initialProps, video)
  const paths: ReadonlyArray<{
    readonly name: string
    readonly evaluate: (
      frame: IntroFrame,
    ) => Effect.Effect<unknown, VideoUI.SceneTreeError | Replay.ReplayError | Schema.SchemaError>
  }> = [
    {
      name: "Effect UI prerender",
      evaluate: (frame: IntroFrame) =>
        intro.propsAt(frame).pipe(Effect.flatMap((props) => VideoUI.prerender(Intro, props, video))),
    },
    {
      name: "Effect UI persistent host",
      evaluate: (frame: IntroFrame) => preview.capture({ props: { ...intro.initialProps, frame } }),
    },
    { name: "Direct scene DSL", evaluate: (frame: IntroFrame) => Scene.decode(direct(frame, { title })) },
  ]

  yield* Console.log(`${frames.length} scene evaluations per round, ${rounds} measured rounds (no SVG or PNG)`)
  for (const { name, evaluate } of paths) {
    const batch = Effect.forEach(frames, evaluate, { discard: true })
    yield* batch
    const timings = (yield* Effect.forEach(Array.from({ length: rounds }), () =>
      Effect.timed(batch).pipe(Effect.map(([duration]) => Duration.toMillis(duration))),
    )).sort((a, b) => a - b)
    const median = timings[Math.floor(timings.length / 2)]
    yield* Console.log(
      `${name}: median ${median?.toFixed(2)} ms · runs ${timings.map((ms) => ms.toFixed(2)).join(", ")} ms`,
    )
  }
}).pipe(Effect.scoped)

BunRuntime.runMain(main)
