import * as Schema from "effect/Schema"
import * as Scene from "@corte/core/Scene"
import type { Instance } from "./focus.ts"

// How views move over a run of frames, read from where each frame places them: no pixels, no
// tracker. A view's instance keeps its name from one frame to the next while the tree around it
// does, so its samples make a path; a cut ends every path and starts the next, so a cut is never
// read as a jump. What a path does in one step that its own steps around it don't is a jump.

/** A point in the frame's pixels. */
export const Point = Schema.Struct({ x: Schema.Finite, y: Schema.Finite })
export type Point = typeof Point.Type

const Box = Schema.Struct({ left: Schema.Finite, top: Schema.Finite, right: Schema.Finite, bottom: Schema.Finite })

/** One frame looked at: which shot it's in, and every instance of the views asked about. */
export interface Frame {
  readonly frame: number
  readonly shot?: string | undefined
  readonly instances: ReadonlyArray<Instance>
}

/** A view where one frame placed it, and how fast it got there from the sample before. */
export const Sample = Schema.Struct({
  frame: Schema.Int,
  seconds: Schema.Finite,
  box: Box,
  center: Point,
  /** Whether any of it is on the frame: a view placed off it is drawn and not seen. */
  onFrame: Schema.Boolean,
  /** Pixels a second since the sample before on its path; none on a path's first. */
  speed: Schema.optional(Schema.Finite),
})
export type Sample = typeof Sample.Type

/** One instance of a view sampled frame after frame, from where it shows up to where it goes. */
export const Path = Schema.Struct({
  shot: Schema.optional(Schema.String),
  startFrame: Schema.Int,
  /** The last frame sampled on the path. */
  endFrame: Schema.Int,
  /** How far its center went, step by step, in pixels. */
  travelled: Schema.Finite,
  /** The fastest step, in pixels a second. */
  topSpeed: Schema.Finite,
  samples: Schema.Array(Sample),
})
export type Path = typeof Path.Type

/** A cut between two samples: the shot before and the shot after. */
export const Cut = Schema.Struct({
  frame: Schema.Int,
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
})
export type Cut = typeof Cut.Type

/** Something that happened to a view, at a frame; `path` is its index in the view's paths. */
export const Event = Schema.Union([
  /** It shows up: drawn where it wasn't, or moved onto the frame. */
  Schema.Struct({
    kind: Schema.Literal("enters"),
    frame: Schema.Int,
    path: Schema.Int,
    from: Schema.Literals(["nowhere", "offFrame"]),
    /** Between samples further apart than a frame: the frames it happened in, first to last. */
    within: Schema.optional(Schema.Tuple([Schema.Int, Schema.Int])),
  }),
  /** It goes: no longer drawn, or moved off the frame. */
  Schema.Struct({
    kind: Schema.Literal("exits"),
    frame: Schema.Int,
    path: Schema.Int,
    to: Schema.Literals(["nowhere", "offFrame"]),
    /** Between samples further apart than a frame: the frames it happened in, first to last. */
    within: Schema.optional(Schema.Tuple([Schema.Int, Schema.Int])),
  }),
  /**
   * One step much longer than the steps either side of it: a discontinuity, not a cut, and not an
   * ease, whose steps grow and shrink a little at a time. Out of rest and straight back is one.
   */
  Schema.Struct({
    kind: Schema.Literal("jump"),
    frame: Schema.Int,
    path: Schema.Int,
    from: Point,
    to: Point,
    pixels: Schema.Finite,
    /** How far the steps just before and after it go in a frame, the longer of the two. */
    around: Schema.Finite,
    within: Schema.optional(Schema.Tuple([Schema.Int, Schema.Int])),
  }),
])
export type Event = typeof Event.Type

/** How one view moved over the run. */
export const Motion = Schema.Struct({
  view: Schema.String,
  /** Samples that drew it, on the frame or off it. */
  drawn: Schema.Int,
  /** The most instances one frame drew of it: over one, each is a path of its own. */
  instances: Schema.Int,
  paths: Schema.Array(Path),
  events: Schema.Array(Event),
})
export type Motion = typeof Motion.Type

/** The frames a motion was read over: from the first up to `endFrame`, every how many, how many in all. */
export const Coverage = Schema.Struct({
  startFrame: Schema.Int,
  endFrame: Schema.Int,
  every: Schema.Int,
  sampled: Schema.Int,
})

const tenth = (value: number) => Math.round(value * 10) / 10

const centerOf = (box: typeof Box.Type): Point => ({
  x: tenth((box.left + box.right) / 2),
  y: tenth((box.top + box.bottom) / 2),
})

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y)

/** A step this many times the longer of the steps either side of it is a jump. */
const jumpRatio = 6
/** A step of at most this many pixels a frame is rest. */
const rest = 1

/**
 * The jumps along a path: a step of at least `floor` pixels, and `jumpRatio` times the longer of
 * the steps either side, or of rest. Steps are per frame, so samples further apart than a frame
 * compare; a step with none either side, a path of one step, is no jump: there's nothing to say so.
 */
const jumpsOf = (path: Path, index: number, floor: number): ReadonlyArray<Event> => {
  const steps = path.samples.slice(1).map((sample, at) => {
    const before = path.samples[at] ?? sample
    const pixels = distance(before.center, sample.center)
    return { before, sample, pixels, perFrame: pixels / Math.max(1, sample.frame - before.frame) }
  })
  return steps.flatMap(({ before, sample, pixels, perFrame }, at): ReadonlyArray<Event> => {
    const either = [steps[at - 1]?.perFrame, steps[at + 1]?.perFrame].filter((step) => step !== undefined)
    if (pixels < floor || either.length === 0) return []
    const around = Math.max(...either)
    if (perFrame < jumpRatio * Math.max(rest, around)) return []
    const gap = sample.frame - before.frame
    return [
      {
        kind: "jump",
        frame: sample.frame,
        path: index,
        from: before.center,
        to: sample.center,
        pixels: tenth(pixels),
        around: tenth(around),
        ...(gap > 1 ? { within: [before.frame + 1, sample.frame] as const } : {}),
      },
    ]
  })
}

/** The cuts between the frames sampled. */
export const cutsOf = (frames: ReadonlyArray<Frame>): ReadonlyArray<Cut> =>
  frames.slice(1).flatMap((frame, index): ReadonlyArray<Cut> => {
    const before = frames[index]
    if (before === undefined || before.shot === frame.shot) return []
    return [
      {
        frame: frame.frame,
        ...(before.shot === undefined ? {} : { from: before.shot }),
        ...(frame.shot === undefined ? {} : { to: frame.shot }),
      },
    ]
  })

/**
 * How a view moved over the frames sampled, in order: its paths, each an instance seen sample after
 * sample, and where it entered, exited and jumped. A frame's tree can rename an instance that
 * didn't go anywhere, as when something is added before it: one instance gone and one come in its
 * place, in the same shot, is the same one going on.
 */
export const analyze = (
  view: string,
  frames: ReadonlyArray<Frame>,
  { width, height, fps }: { readonly width: number; readonly height: number; readonly fps: number },
): Motion => {
  const onFrame = (box: typeof Box.Type) => box.right > 0 && box.bottom > 0 && box.left < width && box.top < height
  // A jump is at least a fiftieth of the frame's diagonal: smaller is a nudge, whatever its path does.
  const floor = Math.max(2, Math.hypot(width, height) / 50)
  const paths: Array<{ shot?: string; samples: Array<Sample> }> = []
  // The path each instance drawn in the sample before is on, by the index of the path.
  let open = new Map<string, number>()
  const events: Array<Event> = []
  let drawn = 0
  let most = 0
  frames.forEach((frame, at) => {
    const seen = frame.instances.filter((placed) => placed.view === view)
    if (seen.length > 0) drawn++
    most = Math.max(most, seen.length)
    const cut = at > 0 && frames[at - 1]?.shot !== frame.shot
    // Samples further apart than a frame say where something happened only to within the gap.
    const since = frames[at - 1]?.frame
    const gap = since !== undefined && frame.frame - since > 1 ? { within: [since + 1, frame.frame] as const } : {}
    const kept = cut ? new Map<string, number>() : open
    // One instance gone and one new, in the same shot: renamed, not replaced.
    const gone = [...kept.keys()].filter((instance) => !seen.some((placed) => placed.instance === instance))
    const fresh = seen.filter((placed) => !kept.has(placed.instance))
    const [renamed] = gone
    const [arrived] = fresh
    if (gone.length === 1 && fresh.length === 1 && renamed !== undefined && arrived !== undefined) {
      const path = kept.get(renamed)
      kept.delete(renamed)
      if (path !== undefined) kept.set(arrived.instance, path)
    }
    // What the sample before drew and this one doesn't is gone; a cut ends every path unsaid.
    for (const [instance, path] of kept) {
      if (seen.some((placed) => placed.instance === instance)) continue
      if (paths[path]?.samples.at(-1)?.onFrame === true) {
        events.push({ kind: "exits", frame: frame.frame, path, to: "nowhere", ...gap })
      }
    }
    const next = new Map<string, number>()
    for (const { instance, box } of seen) {
      const center = centerOf(box)
      const visible = onFrame(box)
      const index = kept.get(instance)
      const path = index === undefined ? undefined : paths[index]
      const before = path?.samples.at(-1)
      const speed =
        before === undefined ? undefined : distance(before.center, center) / ((frame.frame - before.frame) / fps)
      const sample: Sample = {
        frame: frame.frame,
        seconds: Number((frame.frame / fps).toFixed(6)),
        box,
        center,
        onFrame: visible,
        ...(speed === undefined ? {} : { speed: tenth(speed) }),
      }
      if (index === undefined || path === undefined) {
        const started = paths.push({ ...(frame.shot === undefined ? {} : { shot: frame.shot }), samples: [sample] }) - 1
        next.set(instance, started)
        // What's there from the first sample, or from a cut, didn't enter: it was there.
        if (visible && at > 0 && !cut) {
          events.push({ kind: "enters", frame: frame.frame, path: started, from: "nowhere", ...gap })
        }
      } else {
        path.samples.push(sample)
        next.set(instance, index)
        if (visible && before?.onFrame === false) {
          events.push({ kind: "enters", frame: frame.frame, path: index, from: "offFrame", ...gap })
        }
        if (!visible && before?.onFrame === true) {
          events.push({ kind: "exits", frame: frame.frame, path: index, to: "offFrame", ...gap })
        }
      }
    }
    open = next
  })
  const finished: ReadonlyArray<Path> = paths.map(({ shot, samples }) => {
    const steps = samples.slice(1).map((sample, at) => distance((samples[at] ?? sample).center, sample.center))
    return {
      ...(shot === undefined ? {} : { shot }),
      startFrame: samples[0]?.frame ?? 0,
      endFrame: samples.at(-1)?.frame ?? 0,
      travelled: tenth(steps.reduce((sum, step) => sum + step, 0)),
      topSpeed: Math.max(0, ...samples.map((sample) => sample.speed ?? 0)),
      samples,
    }
  })
  return {
    view,
    drawn,
    instances: most,
    paths: finished,
    events: [...events, ...finished.flatMap((path, index) => jumpsOf(path, index, floor))].sort(
      (a, b) => a.frame - b.frame,
    ),
  }
}

/**
 * A view `corte motion` was asked about that no frame sampled draws: misspelled, or drawn only
 * outside the run. The views the run draws instead.
 */
export class MotionError extends Schema.TaggedError<MotionError>("corte/cli/MotionError")("MotionError", {
  missing: Schema.Array(Schema.String),
  startFrame: Schema.Int,
  endFrame: Schema.Int,
  drawn: Schema.Array(Schema.String),
}) {
  override get message(): string {
    const missing = this.missing.map((name) => `"${name}"`).join(", ")
    const drawn = this.drawn.length === 0 ? "none" : this.drawn.join(", ")
    return `No frame from ${this.startFrame} up to ${this.endFrame} draws ${missing}. The views they draw: ${drawn}`
  }
}

const point = ({ x, y }: Point) => `(${x}, ${y})`

/** What a motion says, a line each, for a person reading a terminal. */
export const describe = (motion: Motion): ReadonlyArray<string> => [
  `${motion.view}: ${motion.paths.length === 1 ? "1 path" : `${motion.paths.length} paths`}, drawn in ${motion.drawn} samples${motion.instances > 1 ? `, up to ${motion.instances} at once` : ""}`,
  ...motion.paths.map((path, index) => {
    const first = point(path.samples[0]?.center ?? { x: 0, y: 0 })
    const last = point(path.samples.at(-1)?.center ?? { x: 0, y: 0 })
    const went =
      path.travelled === 0
        ? `still at ${first}`
        : `from ${first} to ${last}, ${path.travelled} px, at most ${path.topSpeed} px/s`
    return `  path ${index}${path.shot === undefined ? "" : ` in ${path.shot}`}: frames ${path.startFrame}–${path.endFrame}, ${went}`
  }),
  ...motion.events.map((event) => `  frame ${event.frame}: ${told(event)}`),
]

const told = (event: Event) => {
  const where = event.within === undefined ? "" : `, somewhere in frames ${event.within[0]}–${event.within[1]}`
  switch (event.kind) {
    case "enters":
      return `path ${event.path} enters${event.from === "offFrame" ? " from off the frame" : ""}${where}`
    case "exits":
      return `path ${event.path} ${event.to === "offFrame" ? "leaves the frame" : "is gone"}${where}`
    case "jump":
      return `path ${event.path} jumps ${event.pixels} px, ${point(event.from)} to ${point(event.to)}, where the steps around it go ${event.around} px a frame${where}`
  }
}

/** What a run looked at every few frames can't be sure of. */
export const warningsOf = (every: number): ReadonlyArray<string> =>
  every === 1
    ? []
    : [
        `Looked at every ${every} frames: a jump between two samples shows only when it outweighs the steps around it, and where things enter, leave or jump is known to within ${every} frames. --every 1 looks at every frame`,
      ]

// --- The trail: the paths drawn over a frame ---------------------------------------------------

/** A color for each view followed, in the order they were asked for, bright over a dimmed frame. */
const trailColors = ["#4FD1FF", "#FFC857", "#3EC9A7", "#C77DFF", "#FF7A59", "#5B8CFF"]
const jumpColor = "#FF3B3B"
/** How many outlines of where it was each path leaves, at most, evenly spread. */
const ghosts = 8

/**
 * The paths drawn over a frame, the first of the run, dimmed: each view's centers joined in its
 * color, a dot at every sample, an outline of where it was at a few, a jump as a red line, and,
 * when the film has a font, the frame at each path's ends and at each event.
 */
export const trail = (
  reference: Scene.Frame,
  motions: ReadonlyArray<Motion>,
  { labeled }: { readonly labeled: boolean },
): Scene.Frame => {
  const scale = Math.max(1, Math.hypot(reference.width, reference.height) / 1000)
  const label = (x: number, y: number, text: string, fill: string): ReadonlyArray<Scene.Node> =>
    labeled ? [Scene.Text({ x: x + 6 * scale, y: y - 6 * scale, fontSize: 13 * scale, fill, text })] : []
  const drawn = motions.flatMap((motion, at) => {
    const color = trailColors[at % trailColors.length] ?? "#FFFFFF"
    const paths = motion.paths.flatMap((path): ReadonlyArray<Scene.Node> => {
      const [first] = path.samples
      const last = path.samples.at(-1)
      if (first === undefined || last === undefined) return []
      const every = Math.max(1, Math.ceil(path.samples.length / ghosts))
      const outlines = path.samples
        .filter((_, index) => index % every === 0 || index === path.samples.length - 1)
        .map(({ box }) =>
          Scene.Rect({
            x: box.left,
            y: box.top,
            width: Math.max(1, box.right - box.left),
            height: Math.max(1, box.bottom - box.top),
            stroke: { color, width: scale },
          }),
        )
      const line = path.samples.map(({ center }, index) => `${index === 0 ? "M" : "L"}${center.x} ${center.y}`)
      return [
        Scene.Group({ opacity: 0.45, children: outlines }),
        ...(path.samples.length > 1
          ? [Scene.Path({ d: line.join(" "), stroke: { color, width: 2 * scale, join: "round", cap: "round" } })]
          : []),
        ...path.samples.map(({ center }) =>
          Scene.Ellipse({ cx: center.x, cy: center.y, rx: 2.5 * scale, ry: 2.5 * scale, fill: color }),
        ),
        ...label(first.center.x, first.center.y, `${motion.view} ${first.frame}`, color),
        ...(path.samples.length > 1 ? label(last.center.x, last.center.y, `${last.frame}`, color) : []),
      ]
    })
    const events = motion.events.flatMap((event): ReadonlyArray<Scene.Node> => {
      if (event.kind !== "jump") return []
      return [
        Scene.Path({
          d: `M${event.from.x} ${event.from.y} L${event.to.x} ${event.to.y}`,
          stroke: { color: jumpColor, width: 3 * scale, cap: "round" },
        }),
        ...label(event.to.x, event.to.y + 20 * scale, `jump ${event.frame}`, jumpColor),
      ]
    })
    return [...paths, ...events]
  })
  return Scene.Frame({
    width: reference.width,
    height: reference.height,
    root: Scene.Group({
      children: [
        reference.root,
        Scene.Rect({ x: 0, y: 0, width: reference.width, height: reference.height, fill: "#000000", opacity: 0.55 }),
        ...drawn,
      ],
    }),
  })
}
