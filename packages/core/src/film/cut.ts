import * as Cause from "effect/Cause"
import * as Data from "effect/Data"
import * as Duration from "effect/Duration"
import * as Schema from "effect/Schema"
import type * as Cut from "../cut.ts"
import type { Layout } from "../film.ts"
import type * as Scene from "../scene.ts"
import * as Moment from "../moment.ts"
import { FrameIndex } from "../time/frame-index.ts"
import { framesBefore } from "../time/frames.ts"
import type { Timing } from "./timeline.ts"

// A cut belongs to the frame it falls in. Only the last shot holds through a partial final frame.
// Transitions straddle the start of the cut's frame, blending the frames that start in their span.
export const shotsAt = (
  timing: Pick<Timing, "shots" | "end" | "requiredFps">,
  fps: Moment.FrameRate,
): ReadonlyArray<Cut.Shot> => {
  if (timing.requiredFps !== undefined && timing.requiredFps !== fps) {
    throw new Cause.IllegalArgumentError(
      `This timeline counts frames at ${timing.requiredFps} fps. Run Film.layout again with { fps: ${fps} } before changing the cut's rate`,
    )
  }
  if (isOnFrames(timing) && timing.fps === fps) return timing.shots
  return [...timing.shots]
    .sort((a, b) => Moment.Order(a.start, b.start))
    .map(({ transition, ...shot }, index, ordered) => {
      const startFrame = FrameIndex.make(Moment.toFrame(shot.start, fps))
      const endFrame = index === ordered.length - 1 ? framesBefore(timing.end, fps) : Moment.toFrame(shot.end, fps)
      const placed = { ...shot, startFrame, durationInFrames: endFrame - startFrame }
      if (transition === undefined) return placed
      if (!Duration.isDuration(transition.over)) {
        const count = transition.over.frames
        return {
          ...placed,
          transition: {
            ...transition,
            startFrame: FrameIndex.make(Math.max(0, startFrame - Math.floor(count / 2))),
            durationInFrames: count,
          },
        }
      }
      const cut = Moment.fromFrameUnsafe(startFrame, fps)
      const half = Duration.divideUnsafe(transition.over, 2)
      const first = FrameIndex.make(framesBefore(Moment.subtract(cut, half), fps))
      return {
        ...placed,
        transition: {
          ...transition,
          startFrame: first,
          durationInFrames: framesBefore(Moment.add(cut, half), fps) - first,
        },
      }
    })
}

type LaidOut = Pick<Layout, "timing" | "sounds" | "takes" | "nests">

type FramedTiming = Omit<Timing, "shots"> & { readonly shots: ReadonlyArray<Cut.Shot> }
// Only timings sampled here can reuse their frames. Editing one by spread loses that guarantee.
class OnFrames extends Data.Class<FramedTiming & { readonly fps: Moment.FrameRate }> {}
const isOnFrames = Schema.is(Schema.instanceOf(OnFrames))

export interface FramedLayout extends Pick<Layout, "sounds" | "takes"> {
  readonly timing: FramedTiming
  readonly nests: ReadonlyMap<string, { readonly size: Scene.Viewport; readonly timing: FramedTiming }>
}

// Keep the same shots in the layout, the cut a view reads and the picture that draws it.
// Assign frames before listening so the mix and the picture share the same timing, too.
export const layoutAt = (layout: LaidOut, fps: Moment.FrameRate): FramedLayout => {
  const onFrames = (timing: Timing) => new OnFrames({ ...timing, fps, shots: shotsAt(timing, fps) })
  return {
    ...layout,
    timing: onFrames(layout.timing),
    nests: new Map(
      [...layout.nests].map(([name, { size, timing }]) => [name, { size, timing: onFrames(timing) }] as const),
    ),
  }
}
