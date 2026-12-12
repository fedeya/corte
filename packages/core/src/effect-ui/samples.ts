import * as Component from "effect/ui/Component"
import * as Schema from "effect/Schema"
import * as Rate from "../internal/rate.ts"
import * as MomentValue from "../moment.ts"
import { Now } from "../internal/clock.ts"

/**
 * The moment of the stretch a component is in: `reads: { time: Video.Time }`, then `h.reads.time`.
 * VideoUI puts one above everything it draws, and `Video.during` and `Video.at` give a part of the
 * tree a moment of its own. Rendering a reader with no moment above it doesn't type-check.
 *
 * @category shared state
 */
export const Time = Component.sharedKey({ name: "TimeProvider", schema: Now })

/** Starts a timeline of its own at `now`: the root of a frame, or a part drawn at another moment. */
export const TimeAt = Component.define({
  name: "TimeProvider",
  props: Schema.Struct({ now: Now }),
  model: Schema.Struct({}),
  message: Schema.Never,
  shares: { key: Time, schema: Now, value: ({ props }) => props.now },
}).make({ init: () => ({}), update: {}, parts: (p) => ({ now: p.props.now }) })

export const ShutterOptions = Schema.Struct({
  open: Schema.optional(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
  samples: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }))),
})
export const decodeShutter = Schema.decodeUnknownSync(ShutterOptions)

export const Shutter = Component.define({
  name: "Shutter",
  props: ShutterOptions,
  model: Schema.Null,
  message: Schema.Never,
  reads: { time: Time },
}).make({
  init: () => null,
  update: {},
  parts: ({ reads: { time }, props: { open = 0.5, samples = 8 } }) => ({ exposures: exposuresAt(time, open, samples) }),
})

// The samples of an exposure centered on the frame, each a moment between two frames: counted in
// frames, as a shutter's opening is a share of one, and kept inside the stretch.
export const exposuresAt = (time: Now, open: number, samples: number): ReadonlyArray<Now> => {
  const { fps, at } = time
  const frame = time.age * fps
  const left = time.remaining * fps
  if (open === 0 || samples === 1 || frame < 0 || left <= 0) return [time]
  const first = Math.max(0, frame - open / 2)
  const last = frame + Math.min(left, open / 2)
  return Array.from({ length: samples }, (_, index) => {
    const moved = first + ((last - first) * (index + 0.5)) / samples - frame
    return {
      age: time.age + moved / fps,
      remaining: time.remaining - moved / fps,
      fps,
      at: MomentValue.fromFlicksUnsafe(Rate.shift(at.flicks, moved, fps)),
    }
  })
}
