// Sources for tests/source-threads.test.ts. Each paints where it was drawn: green on a render's
// thread, red on the main one, and its `shade` in blue. It takes `wait` milliseconds to draw, and
// throws when told to.
import { isMainThread } from "node:worker_threads"
import { Effect, Schema } from "effect"
import { Pixels } from "corte"

const Params = Schema.Struct({ shade: Schema.Int, wait: Schema.Int, fail: Schema.optionalKey(Schema.Boolean) })

const clock = new Int32Array(new SharedArrayBuffer(4))

const paint: Pixels.Draw<typeof Params.Type> = ({ rgba }, { shade, wait, fail }, inputs) => {
  Atomics.wait(clock, 0, 0, wait)
  if (fail === true) throw new Error("The pen ran dry")
  const under = inputs.get("under")
  for (let at = 0; at < rgba.length; at += 4) {
    rgba.set(isMainThread ? [255, 0, 0, 255] : [0, 255, shade, 255], at)
    // An input shows through where it has ink, as the frame gave it.
    if (under !== undefined && (under.rgba[at + 3] ?? 0) > 0) rgba.set(under.rgba.subarray(at, at + 4), at)
  }
}

export const Where = Pixels.source("Where", { params: Params, draw: paint })

// Two sources by one name: a thread can't tell which a render means.
export const Twin = Pixels.source("Twin", { params: Params, draw: paint })
export const OtherTwin = Pixels.source("Twin", { params: Params, draw: () => {} })

// Prepared: what `prepare` reads may be only here.
export const Ready = Pixels.source("Ready", { params: Params, prepare: Effect.succeed(paint) })
