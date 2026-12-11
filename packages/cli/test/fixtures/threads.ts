// A film for tests/source-threads.test.ts, whose sources a render's threads prepare from its
// composition. Each paints where it was drawn: green on a render's thread, red on the main one, and
// its `shade` in blue. It takes `wait` milliseconds to draw, and throws when told to.
import { isMainThread } from "node:worker_threads"
import { Context, Effect, Layer, Schema } from "effect"
import { Composition, Film, Pixels, Video } from "corte-video"

const Params = Schema.Struct({ shade: Schema.Int, wait: Schema.Int, fail: Schema.optionalKey(Schema.Boolean) })

const clock = new Int32Array(new SharedArrayBuffer(4))

const painting =
  (green: number): Pixels.Draw<typeof Params.Type> =>
  ({ rgba }, { shade, wait, fail }, inputs) => {
    Atomics.wait(clock, 0, 0, wait)
    if (fail === true) throw new Error("The pen ran dry")
    const under = inputs.get("under")
    for (let at = 0; at < rgba.length; at += 4) {
      rgba.set(isMainThread ? [255, 0, 0, 255] : [0, green, shade, 255], at)
      // An input shows through where it has ink, as the frame gave it.
      if (under !== undefined && (under.rgba[at + 3] ?? 0) > 0) rgba.set(under.rgba.subarray(at, at + 4), at)
    }
  }

export const Where = Pixels.source("Where", { params: Params, draw: painting(255) })

// Prepared: the thread prepares it too.
export const Ready = Pixels.source("Ready", { params: Params, prepare: Effect.succeed(painting(255)) })

/** A service of the film's own, which the composition is provided. */
export class Ink extends Context.Service<Ink, { readonly green: number }>()("fixtures/Ink") {}

// Prepared with the film's service: a thread is provided it as the composition is, so it paints
// with the ink the film gives, 200 green.
export const Inked = Pixels.source("Inked", {
  params: Params,
  prepare: Effect.gen(function* () {
    const { green } = yield* Ink
    return painting(green)
  }),
})

// Prepared here and not on a thread: it says why, and draws here.
export const Dry = Pixels.source("Dry", {
  params: Params,
  prepare: Effect.sync(() => {
    if (!isMainThread) throw new Error("The ink is only on the main thread")
    return painting(255)
  }),
})

// Not declared by the film: a thread can't prepare it.
export const Stray = Pixels.source("Stray", { params: Params, draw: painting(255) })

// A filter: it paints its first pixel with where it was drawn, the layer's box's left edge plus 100
// and its scale times 100, and leaves the rest as the layer drew it.
export const Placing = Pixels.filter("Placing", {
  params: Schema.Struct({ wait: Schema.Int }),
  draw: ({ rgba, box, scale }, { wait }) => {
    Atomics.wait(clock, 0, 0, wait)
    rgba.set([isMainThread ? 255 : 0, box.left + 100, scale * 100, 255], 0)
  },
})

const Blank = Video.view({ name: "Blank", view: (h) => h.group() })

export default Composition.entry(
  Film.composition({
    video: { width: 4, height: 2, fps: 30 },
    assets: { sources: [Where, Ready, Inked, Dry, Placing] },
    timeline: () => Film.shot(Blank, { length: "1 second" }),
  }).pipe(Composition.provide(Layer.succeed(Ink, { green: 200 }))),
)
