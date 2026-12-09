import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as CliError from "effect/cli/CliError"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import { answering, Json } from "../terminal/report.ts"
import * as Preview from "../preview/server.ts"
import { sourceArgs } from "../flags.ts"
import { canvasFor, prepare } from "../film.ts"

const port = Flag.Int("port").pipe(
  Flag.withSchema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))),
  Flag.withDescription("Port for the preview server"),
  Flag.withDefault(3210),
)

export const preview = Command.make(
  "preview",
  { ...sourceArgs, port },
  Effect.fn("CLI.preview")(
    function* ({ composition, input, nest, port }) {
      if (!(yield* Preview.isServer)) {
        const code = yield* Preview.watch({ json: yield* Json })
        if (code !== 0) {
          return yield* new CliError.UserError({
            userMessage: `The preview server exited with code ${code}`,
            cause: code,
          })
        }
        return
      }
      return yield* Preview.serve({
        prepare: Effect.gen(function* () {
          const prepared = yield* prepare(composition, input, nest)
          const canvas = yield* canvasFor(prepared.assets, prepared.video)
          return { prepared, canvas }
        }),
        file: composition,
        port,
        json: yield* Json,
      })
    },
    (effect) => effect.pipe(Effect.scoped, answering),
  ),
).pipe(Command.withDescription("Preview a composition in the browser; it reloads when you save"))
