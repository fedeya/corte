// A film for tests/source-threads.test.ts, whose sources a render's threads find in its composition
// and draw with the data the render's own thread loaded. Each paints where it was drawn: green on a
// render's thread, red on the main one, and its `shade` in blue. It takes `wait` milliseconds to
// draw, and throws when told to.
import { isMainThread } from "node:worker_threads"
import { Context, Effect, Layer, Schema, SchemaTransformation } from "effect"
import { Composition, Film, Pixels, Video } from "corte-video"

const Params = Schema.Struct({ shade: Schema.Int, wait: Schema.Int, fail: Schema.optionalKey(Schema.Boolean) })

const clock = new Int32Array(new SharedArrayBuffer(4))

const paint = (
  { rgba }: Pixels.Canvas,
  { shade, wait, fail }: typeof Params.Type,
  inputs: Pixels.Inputs,
  green: number,
) => {
  Atomics.wait(clock, 0, 0, wait)
  if (fail === true) throw new Error("The pen ran dry")
  const under = inputs.get("under")
  for (let at = 0; at < rgba.length; at += 4) {
    rgba.set(isMainThread ? [255, 0, 0, 255] : [0, green, shade, 255], at)
    // An input shows through where it has ink, as the frame gave it.
    if (under !== undefined && (under.rgba[at + 3] ?? 0) > 0) rgba.set(under.rgba.subarray(at, at + 4), at)
  }
}

const Ink = Schema.Struct({ green: Schema.Int })

export const Where = Pixels.source("Where", {
  params: Params,
  draw: (canvas, params, inputs) => paint(canvas, params, inputs, 255),
})

/** A service of the film's own, which the composition is provided. */
export class Inkwell extends Context.Service<Inkwell, { readonly green: number }>()("fixtures/Inkwell") {}

// Loaded from the film's service: a thread is sent the ink, 200 green, and never builds the service,
// which only builds on the main thread.
export const Inked = Pixels.source("Inked", {
  params: Params,
  load: Pixels.load(Ink, Effect.service(Inkwell)),
  draw: (canvas, params, inputs, { green }) => paint(canvas, params, inputs, green),
})

// Loaded from what only the main thread has: a thread draws it all the same, with the data it's sent.
export const Local = Pixels.source("Local", {
  params: Params,
  load: Pixels.load(
    Ink,
    Effect.sync(() => {
      if (!isMainThread) throw new Error("The ink is only on the main thread")
      return { green: 150 }
    }),
  ),
  draw: (canvas, params, inputs, { green }) => paint(canvas, params, inputs, green),
})

/** A working object, not data: a thread can't be sent it, only build it again from its ink. */
export class Pen {
  readonly green: number
  constructor(green: number) {
    this.green = green
  }
  paint(canvas: Pixels.Canvas, params: typeof Params.Type, inputs: Pixels.Inputs) {
    paint(canvas, params, inputs, this.green)
  }
}

// Loaded as ink, and built into a pen by its Schema wherever it draws: on each thread too.
export const Built = Pixels.source("Built", {
  params: Params,
  load: Pixels.load(
    Ink.pipe(
      Schema.decodeTo(
        Schema.instanceOf(Pen),
        SchemaTransformation.transform({ decode: ({ green }) => new Pen(green), encode: ({ green }) => ({ green }) }),
      ),
    ),
    Effect.succeed({ green: 120 }),
  ),
  draw: (canvas, params, inputs, pen) => pen.paint(canvas, params, inputs),
})

// Not declared by the film: a thread can't find it.
export const Stray = Pixels.source("Stray", {
  params: Params,
  draw: (canvas, params, inputs) => paint(canvas, params, inputs, 255),
})

// A filter that loads where it draws from: it paints its first pixel with where it was drawn, the
// layer's box's left edge plus the loaded 100 and its scale times 100, and leaves the rest as the
// layer drew it.
export const Placing = Pixels.filter("Placing", {
  params: Schema.Struct({ wait: Schema.Int }),
  load: Pixels.load(Schema.Struct({ from: Schema.Int }), Effect.succeed({ from: 100 })),
  draw: ({ rgba, box, scale }, { wait }, _layer, { from }) => {
    Atomics.wait(clock, 0, 0, wait)
    rgba.set([isMainThread ? 255 : 0, box.left + from, scale * 100, 255], 0)
  },
})

const Blank = Video.view({ name: "Blank", view: (h) => h.group() })

export default Composition.entry(
  Film.composition({
    video: { width: 4, height: 2, fps: 30 },
    assets: { sources: [Where, Inked, Local, Built, Placing] },
    timeline: () => Film.shot(Blank, { length: "1 second" }),
  }).pipe(
    Composition.provide(
      Layer.effect(
        Inkwell,
        Effect.sync(() => {
          if (!isMainThread) throw new Error("The film's services were built on a thread")
          return { green: 200 }
        }),
      ),
    ),
  ),
)
