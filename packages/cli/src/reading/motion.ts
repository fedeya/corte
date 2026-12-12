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
 * The jumps along a path: one step, or two in a row, each of at least `floor` pixels and
 * `jumpRatio` times the longer of the steps either side of them, or of rest. Two in a row is a
 * thing that goes away for a frame and comes back, or pops in two frames; an ease grows its steps
 * a little at a time, and is neither. Steps are per frame, so samples further apart than a frame
 * compare; steps with none either side, a path of one step, are no jump: there's nothing to say so.
 */
const jumpsOf = (path: Path, index: number, floor: number): ReadonlyArray<Event> => {
  const steps = path.samples.slice(1).map((sample, at) => {
    const before = path.samples[at] ?? sample
    const pixels = distance(before.center, sample.center)
    return { before, sample, pixels, perFrame: pixels / Math.max(1, sample.frame - before.frame) }
  })
  // The longest step either side of the steps from `first` to `last`, if there's one on a side.
  const outside = (first: number, last: number) => {
    const either = [steps[first - 1]?.perFrame, steps[last + 1]?.perFrame].filter((step) => step !== undefined)
    return either.length === 0 ? undefined : Math.max(...either)
  }
  const sudden = (at: number, around: number | undefined) => {
    const step = steps[at]
    return (
      step !== undefined &&
      around !== undefined &&
      step.pixels >= floor &&
      step.perFrame >= jumpRatio * Math.max(rest, around)
    )
  }
  return steps.flatMap(({ before, sample, pixels }, at): ReadonlyArray<Event> => {
    // Alone, or with the step before or after it as a pair.
    const around = [
      sudden(at, outside(at, at)) ? outside(at, at) : undefined,
      sudden(at - 1, outside(at - 1, at)) && sudden(at, outside(at - 1, at)) ? outside(at - 1, at) : undefined,
      sudden(at, outside(at, at + 1)) && sudden(at + 1, outside(at, at + 1)) ? outside(at, at + 1) : undefined,
    ].find((found) => found !== undefined)
    if (around === undefined) return []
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

/** A shot of the film: its key and its frames. */
export interface Shot {
  readonly key: string
  readonly startFrame: number
  readonly durationInFrames: number
}

/**
 * The cuts from `startFrame` up to `endFrame`, where each shot starts, whether a sample falls on it
 * or not: a shot shorter than the gap between samples is still a cut in and a cut out.
 */
export const cutsOf = (shots: ReadonlyArray<Shot>, startFrame: number, endFrame: number): ReadonlyArray<Cut> =>
  [...shots]
    .sort((a, b) => a.startFrame - b.startFrame)
    .flatMap((shot): ReadonlyArray<Cut> => {
      if (shot.startFrame <= startFrame || shot.startFrame >= endFrame) return []
      const before = shots.find(
        (other) =>
          other !== shot &&
          other.startFrame < shot.startFrame &&
          shot.startFrame - 1 < other.startFrame + other.durationInFrames,
      )
      return [{ frame: shot.startFrame, ...(before === undefined ? {} : { from: before.key }), to: shot.key }]
    })

/**
 * Pairs the instances drawn before with those drawn now, each list in the order the frame draws
 * them, keeping that order and going as short a way as can be: the most pairs there can be, the
 * shorter list whole. Returns, for each one now, the index of the one before it pairs with.
 */
const align = (before: ReadonlyArray<Point>, now: ReadonlyArray<Point>): ReadonlyArray<number | undefined> => {
  const swapped = before.length > now.length
  const short = swapped ? now : before
  const long = swapped ? before : now
  // cost[i][j]: the shortest way to pair the first i of `short` with i of the first j of `long`.
  const cost = Array.from({ length: short.length + 1 }, (_, i) =>
    Array.from({ length: long.length + 1 }, (_, j) => (i === 0 ? 0 : j < i ? Number.POSITIVE_INFINITY : 0)),
  )
  for (let i = 1; i <= short.length; i++) {
    for (let j = i; j <= long.length; j++) {
      const a = short[i - 1]
      const b = long[j - 1]
      const paired = (cost[i - 1]?.[j - 1] ?? 0) + (a === undefined || b === undefined ? 0 : distance(a, b))
      const row = cost[i]
      if (row !== undefined) row[j] = Math.min(paired, j > i ? (row[j - 1] ?? 0) : Number.POSITIVE_INFINITY)
    }
  }
  const pairs: Array<readonly [short: number, long: number]> = []
  for (let i = short.length, j = long.length; i > 0; j--) {
    if (j > i && cost[i]?.[j] === cost[i]?.[j - 1]) continue
    pairs.push([i - 1, j - 1])
    i--
  }
  return now.map((_, at) => {
    const pair = pairs.find(([s, l]) => (swapped ? s : l) === at)
    return pair === undefined ? undefined : swapped ? pair[1] : pair[0]
  })
}

/**
 * How a view moved over the frames sampled, in order: its paths, each an instance seen sample after
 * sample, and where it entered, exited and jumped. A cut ends every path. An instance is told
 * apart by where it sits in the frame's tree, which shifts when something is drawn or no longer
 * drawn before it: while the instances drawn are the same, each keeps its path; when they change,
 * they're paired with those before in the order the frame draws them, the nearest way.
 */
export const analyze = (
  view: string,
  frames: ReadonlyArray<Frame>,
  cuts: ReadonlyArray<Cut>,
  { width, height, fps }: { readonly width: number; readonly height: number; readonly fps: number },
): Motion => {
  const onFrame = (box: typeof Box.Type) => box.right > 0 && box.bottom > 0 && box.left < width && box.top < height
  // A jump is at least a fiftieth of the frame's diagonal: smaller is a nudge, whatever its path does.
  const floor = Math.max(2, Math.hypot(width, height) / 50)
  const paths: Array<{ shot?: string; samples: Array<Sample> }> = []
  // The path each instance drawn in the sample before is on, in the order it was drawn.
  let open: ReadonlyArray<readonly [instance: string, path: number]> = []
  const events: Array<Event> = []
  let drawn = 0
  let most = 0
  frames.forEach((frame, at) => {
    const seen = frame.instances.filter((placed) => placed.view === view)
    if (seen.length > 0) drawn++
    most = Math.max(most, seen.length)
    const since = frames[at - 1]?.frame
    const cut = since !== undefined && cuts.some((each) => each.frame > since && each.frame <= frame.frame)
    // Samples further apart than a frame say where something happened only to within the gap.
    const gap = since !== undefined && frame.frame - since > 1 ? { within: [since + 1, frame.frame] as const } : {}
    const kept = cut ? [] : open
    const lastOf = (path: number) => paths[path]?.samples.at(-1)
    const same =
      kept.length === seen.length && kept.every(([instance]) => seen.some((placed) => placed.instance === instance))
    const paired = same
      ? seen.map((placed) => kept.find(([instance]) => instance === placed.instance)?.[1])
      : align(
          kept.map(([, path]) => lastOf(path)?.center ?? { x: 0, y: 0 }),
          seen.map(({ box }) => centerOf(box)),
        ).map((index) => (index === undefined ? undefined : kept[index]?.[1]))
    // What the sample before drew and this one doesn't is gone; a cut ends every path unsaid.
    for (const [, path] of kept) {
      if (paired.includes(path)) continue
      if (lastOf(path)?.onFrame === true) {
        events.push({ kind: "exits", frame: frame.frame, path, to: "nowhere", ...gap })
      }
    }
    const next: Array<readonly [string, number]> = []
    seen.forEach(({ instance, box }, order) => {
      const center = centerOf(box)
      const visible = onFrame(box)
      const index = paired[order]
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
        next.push([instance, started])
        // What's there from the first sample, or from a cut, didn't enter: it was there.
        if (visible && at > 0 && !cut) {
          events.push({ kind: "enters", frame: frame.frame, path: started, from: "nowhere", ...gap })
        }
      } else {
        path.samples.push(sample)
        next.push([instance, index])
        if (visible && before?.onFrame === false) {
          events.push({ kind: "enters", frame: frame.frame, path: index, from: "offFrame", ...gap })
        }
        if (!visible && before?.onFrame === true) {
          events.push({ kind: "exits", frame: frame.frame, path: index, to: "offFrame", ...gap })
        }
      }
    })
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
    labeled
      ? [
          Scene.Text({
            at: { x: x + 6 * scale, y: y - 6 * scale },
            anchor: { y: "baseline" },
            fontSize: 13 * scale,
            fill,
            text,
          }),
        ]
      : []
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
            at: { x: box.left, y: box.top },
            width: Math.max(1, box.right - box.left),
            height: Math.max(1, box.bottom - box.top),
            stroke: { paint: color, width: scale },
          }),
        )
      const line = path.samples.map(({ center }, index) => `${index === 0 ? "M" : "L"}${center.x} ${center.y}`)
      return [
        Scene.Group({ opacity: 0.45, children: outlines }),
        ...(path.samples.length > 1
          ? [Scene.Path({ d: line.join(" "), stroke: { paint: color, width: 2 * scale, join: "round", cap: "round" } })]
          : []),
        ...path.samples.map(({ center }) =>
          Scene.Ellipse({ at: center, anchor: "center", width: 5 * scale, height: 5 * scale, fill: color }),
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
          stroke: { paint: jumpColor, width: 3 * scale, cap: "round" },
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
        // The reference's root, in a group the frame's size that lays it out as the frame does: one
        // placed by its align or anchor stays there, one that isn't fills it.
        Scene.Group({
          width: reference.width,
          height: reference.height,
          layout: { direction: "overlap", fit: "expand" },
          children: [reference.root],
        }),
        Scene.Rect({ width: "fill", height: "fill", fill: "#000000", opacity: 0.55 }),
        ...drawn,
      ],
    }),
  })
}
