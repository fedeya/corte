import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import type * as Schema from "effect/Schema"
import * as Easing from "../easing.ts"
import { FrameError, type FrameIndex, FrameOutOfRangeError } from "./value.ts"
import type * as Cut from "../cut.ts"
import type { SceneTreeError } from "../effect-ui/renderer.ts"
import * as Decoded from "../scene/decoded.ts"
import * as DrawnBy from "../scene/drawn-by.ts"
import type { Draw, TransitionDraw } from "./draw.ts"
import { overlayFrames } from "./shots.ts"
import type * as Metrics from "../text/metrics.ts"
import type { FramedLayout } from "./cut.ts"
import { bounds, contains, spanAt } from "../time/frames.ts"
import { whole } from "./whole.ts"
import type { NestLayout } from "./timeline.ts"
import * as Clock from "../time/clock.ts"
import * as Moment from "../moment.ts"
import * as Scene from "../scene.ts"
import { ShotBetweenFramesError, fail } from "./errors.ts"
import { transitionProblem } from "./settle.ts"

// A cut's picture, the film's or a nest's: its shots on the frames they're on, through their
// transitions, and the overlays on at each frame over them, drawn at its size.
export const pictureOf = Effect.fnUntraced(function* (
  {
    timing,
    viewport,
    durationInFrames,
    cut,
    fps,
    withFonts,
  }: {
    readonly timing: FramedLayout["timing"]
    readonly viewport: Scene.Viewport
    readonly durationInFrames: number
    readonly cut: Cut.Shape
    readonly fps: Moment.FrameRate
    readonly withFonts: (
      render: (fonts: Metrics.Fonts) => Effect.Effect<Scene.Frame, SceneTreeError>,
    ) => Effect.Effect<Scene.Frame, SceneTreeError>
  },
  { drawers, overlayDrawers, transitionDrawers }: Pick<NestLayout, "drawers" | "overlayDrawers" | "transitionDrawers">,
) {
  const ordered = cut.shots
  for (const shot of ordered) {
    if (shot.durationInFrames === 0) {
      return yield* new ShotBetweenFramesError({ key: shot.key, length: Moment.distance(shot.start, shot.end), fps })
    }
  }
  if (timing.requiredFps === undefined) {
    const problem = transitionProblem(ordered, fps)
    if (problem !== undefined) return yield* fail(problem)
  }

  // Each shot's drawing, its props or the value it shares decoded once, and the frames it's on screen.
  const shots = yield* Effect.forEach(ordered, (shot) => {
    const drawer = drawers.get(shot.key)
    // `Film.shot` makes one for each key it records.
    if (drawer === undefined) return Effect.die(`No drawing for the shot "${shot.key}"`)
    const transition = shot.transition
    const transitionDrawEffect: Effect.Effect<TransitionDraw | undefined, Schema.SchemaError> =
      transition !== undefined
        ? (() => {
            const transitionDrawer = transitionDrawers.get(transition.name)
            if (transitionDrawer === undefined) {
              return Effect.die(`No drawing for the transition "${transition.name}"`)
            }
            return transitionDrawer({ props: transition.props })
          })()
        : Effect.undefined
    return Effect.all({
      draw: drawer(shot._tag === "Props" ? { props: shot.props } : { value: shot.value }),
      transitionDraw: transitionDrawEffect,
    }).pipe(Effect.map(({ draw, transitionDraw }) => ({ shot, draw, transitionDraw })))
  })
  type Placed = (typeof shots)[number]

  // Each overlay's drawing, its props decoded once, the frames it's on, and the shot it's part of. One
  // part of a shot that's on at the shot's start or end is on for as long as the shot is drawn there,
  // through its transitions: it's drawn with it.
  const overlays = yield* Effect.forEach(timing.overlays, (overlay) => {
    const drawer = overlayDrawers.get(overlay.view)
    // `Film.overlay` makes one for each view it draws.
    if (drawer === undefined) return Effect.die(`No drawing for the overlay "${overlay.key}"`)
    const own = overlay.shot === undefined ? undefined : ordered.find(({ key }) => key === overlay.shot)
    const span = overlayFrames(overlay, { end: timing.end, fps, durationInFrames })
    const seen = own !== undefined && span.first < span.last
    return Effect.map(drawer({ props: overlay.props }), (draw) => ({
      overlay,
      draw,
      ...span,
      // Only one some frame shows is drawn through its shot's transitions: one on for no time, or
      // within a frame, stays off them.
      from: seen && !Moment.isGreaterThan(overlay.start, own.start) ? -Infinity : span.first,
      until: seen && !Moment.isLessThan(overlay.end, own.end) ? Infinity : span.last,
    }))
  })
  type Over = Pick<(typeof overlays)[number], "first" | "last" | "draw">
  // The overlays of `shot`, or over the film with none, on at a frame, in the order they started.
  const onAt = (shot: string | undefined, frame: number) =>
    overlays.filter(({ overlay, from, until }) => overlay.shot === shot && from <= frame && frame < until)
  // A frame with what's drawn over it.
  const over = Effect.fnUntraced(function* (
    picture: Scene.Frame,
    on: ReadonlyArray<Over>,
    frame: number,
    inShot: boolean = false,
  ) {
    if (on.length === 0) return picture
    const drawn = yield* Effect.forEach(on, (overlay) => draw(overlay.draw, overlay, frame))
    // An overlay belonging to this shot keeps its own IDs and can see the picture's IDs.
    // Each shot keeps that scope when two pictures are assembled into a transition.
    const shareAnchors = inShot && drawn.some(({ root }) => root.anchorScope !== undefined)
    const children = shareAnchors
      ? [
          DrawnBy.carry(picture.root, { ...picture.root, anchorScope: undefined }),
          ...drawn.map(({ root }) =>
            root.anchorScope === undefined ? root : DrawnBy.carry(root, { ...root, anchorScope: "inherit" }),
          ),
        ]
      : [picture.root, ...drawn.map(({ root }) => root)]
    const group = Scene.Frame({
      width: viewport.width,
      height: viewport.height,
      root: whole(viewport, { children, ...(shareAnchors ? { anchorScope: "isolated" } : {}) }),
    })
    // Built only from checked frames.
    return Decoded.has(picture) && drawn.every(Decoded.has) ? Decoded.mark(group) : group
  })
  // A shot at a frame, with the overlays that are part of it.
  const drawShot = (placed: Placed, frame: number) =>
    Effect.flatMap(draw(placed.draw, bounds(placed.shot), frame), (picture) =>
      over(picture, onAt(placed.shot.key, frame), frame, true),
    )

  const draw = (drawView: Draw, span: { readonly first: number; readonly last: number }, frame: number) =>
    withFonts((fonts) => drawView({ now: Clock.ofFrames(frame, span, fps), fonts, cut, viewport }))

  // Two shots over a transition centred on their cut, the incoming one over the outgoing one as the
  // frame goes through it: every frame of it shows both.
  const frameLength = Moment.flicksPerSecond / fps
  const across = Effect.fnUntraced(function* (
    outgoing: Placed,
    incoming: Placed,
    transition: NonNullable<Cut.Shot["transition"]>,
    frame: number,
  ) {
    let raw: number
    if (Duration.isDuration(transition.over)) {
      const over = Duration.toSeconds(transition.over) * Moment.flicksPerSecond
      const from = Moment.fromFrameUnsafe(incoming.shot.startFrame, fps).flicks - over / 2
      const at = Moment.fromFrameUnsafe(frame, fps).flicks
      raw = Math.min(1, Math.max(0, (at - from + frameLength) / (over + frameLength)))
    } else {
      // Sample the interior of the blend. A one-frame fade gets exactly half of each picture.
      raw = (frame - transition.startFrame + 1) / (transition.durationInFrames + 1)
    }
    const [before, after] = yield* Effect.all([drawShot(outgoing, frame), drawShot(incoming, frame)], {
      concurrency: 2,
    })
    const drawTransition = incoming.transitionDraw
    if (drawTransition === undefined) return yield* Effect.die(`No drawing for the transition "${transition.name}"`)
    const progress = Easing.evaluate(transition.easing ?? Easing.linear, raw)
    const blended = yield* withFonts((fonts) =>
      drawTransition({
        now: Clock.ofFrames(frame, bounds(transition), fps),
        fonts,
        cut,
        viewport,
        progress,
        outgoing: before,
        incoming: after,
      }),
    )
    return Decoded.has(before) && Decoded.has(after) ? Decoded.mark(blended) : blended
  })

  const pictureAt = Effect.fnUntraced(function* (frame: FrameIndex) {
    if (frame < 0 || frame >= durationInFrames) {
      return yield* new FrameError({ reason: new FrameOutOfRangeError({ frame, durationInFrames }) })
    }
    const index = ordered.findIndex((shot) => contains(shot, frame))
    const current = shots[index]
    // Shots cover the film from its start to its end, and frames past it fail above.
    if (current === undefined) return yield* Effect.die(`No shot covers frame ${frame}`)
    const previous = shots[index - 1]
    const entering = current.shot.transition
    if (previous !== undefined && entering !== undefined && contains(entering, frame)) {
      return yield* across(previous, current, entering, frame)
    }
    const next = shots[index + 1]
    const leaving = next?.shot.transition
    if (next !== undefined && leaving !== undefined && contains(leaving, frame)) {
      return yield* across(current, next, leaving, frame)
    }
    return yield* drawShot(current, frame)
  })

  // The shots, and the overlays over the film on at the frame over them, outside the shots' transitions.
  const withOverlays = (frame: FrameIndex, top: ReadonlyArray<Over> = []) =>
    Effect.flatMap(pictureAt(frame), (picture) => {
      const on: Array<Over> = onAt(undefined, frame)
      const above = spanAt(top, frame)
      if (above !== undefined) on.push(above)
      return over(picture, on, frame)
    })

  return { timing, shots, overlays, drawShot, withOverlays, viewport, durationInFrames }
})

export type Picture = Effect.Success<ReturnType<typeof pictureOf>>
