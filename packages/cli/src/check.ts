import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Schema from "effect/Schema"
import * as Composition from "@corte/core/Composition"
import type * as Pixels from "@corte/core/Pixels"
import type * as Scene from "@corte/core/Scene"
import * as Svg from "@corte/core/Svg"
import { problemOf } from "./report.ts"

// What `corte check` finds without drawing a pixel: it builds every frame's Scene IR, as a render
// would, and names what a frame draws that the composition never declared, and the frames that
// don't build, or that resvg, the default backend, couldn't draw. A render would stop at the first of
// them, at its frame; this lists them all at once. It also lays each frame out as the renderer
// does, and names text and stacks that don't fit their boxes, and text cut by the frame's edge.

/** What a frame draws with, by the name the composition declares it under. */
export interface Reference {
  readonly kind: "font" | "image" | "video" | "source"
  readonly key: string
}

/** A name a frame draws with that the composition doesn't declare, and the frames that do. */
export interface Undeclared extends Reference {
  readonly firstFrame: number
  readonly lastFrame: number
  readonly frames: number
  /** What to change. */
  readonly message: string
}

/** Frames that fail to build, alike: the first, how many, and what they fail with. */
export interface Broken {
  readonly firstFrame: number
  readonly frames: number
  readonly code: string
  readonly message: string
}

/** A box in the frame's pixels. */
export interface Box {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

/**
 * Something wrong with the picture a frame draws, found in the renderer's own layout:
 *
 * - `text_overflow` (error): text with a `maxWidth` or `maxHeight` that doesn't fit them at its
 *   smallest size.
 * - `stack_overflow` (error): what a stack with a size holds runs past its box.
 * - `text_off_frame` (warning): text whose lines hold still partly past the frame's edge; the
 *   padding of a box around them doesn't count. Text that moves across it, as an entrance does,
 *   and text wholly off the frame aren't reported.
 * - `text_off_safe_area` (warning, with `--safe-area`): the same, past the safe area's edge.
 */
export interface Finding {
  readonly code: "text_overflow" | "stack_overflow" | "text_off_frame" | "text_off_safe_area"
  readonly severity: "error" | "warning"
  /** Where it is in the frame's tree, as `corte inspect --json` prints it. */
  readonly node: string
  readonly text?: string
  /** The shot it's in, by the name `--scene` takes; none while a transition blends two. */
  readonly shot?: string
  readonly firstFrame: number
  readonly lastFrame: number
  readonly frames: number
  /** What it covers on its first frame, in the frame's pixels. */
  readonly box: Box
  /** Where it should be: the frame, the safe area, or the stack's box. */
  readonly within?: Box
  /** What's wrong, and what to change. */
  readonly message: string
}

/** What `corte check` found. */
export interface Report {
  /** How many frames it checked: all of them. */
  readonly frames: number
  readonly undeclared: ReadonlyArray<Undeclared>
  readonly broken: ReadonlyArray<Broken>
  readonly picture: ReadonlyArray<Finding>
}

/** How `corte check` looks at the picture. */
export interface Options {
  /** The share of the frame's width and height kept clear at each edge, as a platform's interface needs. */
  readonly safeArea?: number
}

// How far, and past which edges, a box runs out of another.
const past = (box: Box, within: Box) =>
  (
    [
      ["left", within.left - box.left],
      ["top", within.top - box.top],
      ["right", box.right - within.right],
      ["bottom", box.bottom - within.bottom],
    ] as const
  )
    .flatMap(([edge, by]) => (by > 0.5 ? [`${edge} by ${Math.round(by)} px`] : []))
    .join(", ")

// Whether text's lines hold still from one frame to the next: the same top and bottom, and the same
// left, right or middle, whichever its anchor holds while what it says changes, as a counter's does.
// Text that moves, or scales, moves them all. The same but for the rounding of the numbers that place
// it: text that moves a fraction of a pixel a frame is still moving.
const holds = (before: Box, now: Box) => {
  const same = (one: number, other: number) => Math.abs(one - other) < 1e-3
  return (
    same(before.top, now.top) &&
    same(before.bottom, now.bottom) &&
    (same(before.left, now.left) ||
      same(before.right, now.right) ||
      same(before.left + before.right, now.left + now.right))
  )
}

/** What's wrong with one frame's picture, before it's gathered over frames. */
const pictureOf = (
  laid: ReadonlyArray<Svg.Laid>,
  before: ReadonlyMap<string, Box>,
  frame: Box,
  safe: Box | undefined,
) =>
  laid.flatMap(
    ({ node, text, stack, box }): ReadonlyArray<Omit<Finding, "firstFrame" | "lastFrame" | "frames" | "shot">> => {
      if (box === undefined) return []
      if (stack?.overflows === true) {
        return [
          {
            code: "stack_overflow",
            severity: "error",
            node,
            box,
            within: stack.box,
            message: `What the stack at ${node} holds runs past its box: give it more room, less in it, or text that fits (minFontSize)`,
          },
        ]
      }
      if (text === undefined) return []
      const quoted = JSON.stringify(text.text.length > 40 ? `${text.text.slice(0, 39)}…` : text.text)
      const found: Array<Omit<Finding, "firstFrame" | "lastFrame" | "frames" | "shot">> = []
      if (!text.fits) {
        found.push({
          code: "text_overflow",
          severity: "error",
          node,
          text: text.text,
          box,
          message: `Text ${quoted} at ${node} doesn't fit its maxWidth and maxHeight even at ${text.fontSize.toFixed(1)} px: shorten it, give it more room, or a smaller minFontSize`,
        })
      }
      // The edges are about its lines, not the padding of a box around them. Only text that holds
      // still: one moving across the edge is on its way in or out.
      const { lines } = text
      // By where it is in the tree, whatever it says: a counter that ticks holds still.
      const still = before.get(node)
      if (lines === undefined || still === undefined || !holds(still, lines)) return found
      const onFrame = past(lines, frame)
      const onScreen =
        lines.right > frame.left && lines.left < frame.right && lines.bottom > frame.top && lines.top < frame.bottom
      if (onFrame !== "" && onScreen) {
        found.push({
          code: "text_off_frame",
          severity: "warning",
          node,
          text: text.text,
          box: lines,
          within: frame,
          message: `Text ${quoted} at ${node} runs past the frame's ${onFrame}: move it in, or wrap it with maxWidth`,
        })
      } else if (safe !== undefined && onScreen) {
        const offSafe = past(lines, safe)
        if (offSafe !== "") {
          found.push({
            code: "text_off_safe_area",
            severity: "warning",
            node,
            text: text.text,
            box: lines,
            within: safe,
            message: `Text ${quoted} at ${node} runs past the safe area's ${offSafe}: move it in, or wrap it with maxWidth`,
          })
        }
      }
      return found
    },
  )

/** Every font, image, video and source a node draws with, inputs to sources and masks included. */
export const references = (node: Scene.Node): ReadonlyArray<Reference> => {
  switch (node.kind) {
    case "group":
      return [...(node.mask ?? []), ...node.children].flatMap(references)
    case "text": {
      const families = [node.paint.family, ...("runs" in node ? (node.runs ?? []).map((run) => run.family) : [])]
      return families.flatMap((key) => (key === undefined ? [] : [{ kind: "font" as const, key }]))
    }
    case "image":
    case "video":
      return [{ kind: node.kind, key: node.paint.asset }]
    case "pixels":
      return [
        { kind: "source", key: node.paint.source },
        ...(node.inputs ?? []).flatMap((input) => input.children.flatMap(references)),
      ]
    default:
      return []
  }
}

const declare = {
  font: (key: string) => `Font "${key}" isn't declared: add a file for it to assets.fonts, under "${key}"`,
  image: (key: string) =>
    `Image "${key}" isn't declared: add the value Assets.image("${key}", …) makes to assets.images`,
  video: (key: string) =>
    `Video "${key}" isn't declared: add the value Assets.video("${key}", …) makes to assets.videos`,
  source: (key: string) => `Source of pixels "${key}" isn't declared: add the source it names to assets.sources`,
} as const

// Every picture as an empty link: writing the SVG needs no decoded frame. SVG images are drawn, as
// they would be.
const placeholders = (assets: Composition.Prepared<unknown>["assets"]): Svg.Hrefs => ({
  image: (id) => {
    const image = assets.images.get(id)
    return image?.type === "image/svg+xml" ? Svg.inline(image, () => "") : ""
  },
  video: () => "",
})

// A source that fills nothing: a layer's pixels are planned as a render plans them, never drawn.
const idle: Pixels.Drawer = { fill: () => Effect.void }

/** Builds the Scene IR of each of a prepared composition's frames, and says what isn't declared and what doesn't fit. */
export const check = Effect.fnUntraced(function* <E>(prepared: Composition.Prepared<E>, options: Options = {}) {
  const { assets } = prepared
  const declared = {
    font: new Set(Object.keys(assets.fonts.families)),
    image: new Set<string>(assets.images.keys()),
    video: new Set<string>(assets.videos.keys()),
    source: new Set(assets.sources.keys()),
  }
  const undeclared = new Map<string, { -readonly [K in keyof Undeclared]: Undeclared[K] }>()
  const broken = new Map<string, { -readonly [K in keyof Broken]: Broken[K] }>()
  const picture = new Map<string, { -readonly [K in keyof Finding]: Finding[K] }>()
  const { width, height } = prepared.video
  const whole: Box = { left: 0, top: 0, right: width, bottom: height }
  const margin = options.safeArea
  const safe: Box | undefined =
    margin === undefined
      ? undefined
      : { left: width * margin, top: height * margin, right: width * (1 - margin), bottom: height * (1 - margin) }
  // The shot a frame shows, but none while a transition blends two: what's found then may be in either.
  const within = (frame: number, span: { readonly startFrame: number; readonly durationInFrames: number }) =>
    frame >= span.startFrame && frame < span.startFrame + span.durationInFrames
  const shotAt = (frame: number) =>
    prepared.scenes.some(({ transition }) => transition !== undefined && within(frame, transition))
      ? undefined
      : prepared.scenes.find((scene) => within(frame, scene))?.name
  // Where the lines of the text at each node were on the frame before, to tell text that holds still
  // from text that moves.
  let before = new Map<string, Box>()
  for (let frame = 0; frame < prepared.video.durationInFrames; frame++) {
    const built = yield* Effect.exit(prepared.sceneAt(Composition.FrameIndex.make(frame)))
    if (Exit.isFailure(built)) {
      const { code, message } = problemOf(Cause.squash(built.cause))
      const seen = broken.get(message)
      if (seen === undefined) broken.set(message, { firstFrame: frame, frames: 1, code, message })
      else seen.frames++
      continue
    }
    // Written as for resvg, without the pictures: a node resvg couldn't reach, once for each node.
    // Its layers are written first as groups. Only a frame that can't be written so is written as a
    // render writes it, each layer's children on the layer's own pixels, left blank, and the frame
    // with the layer's picture in their place: planning a layer culls what it can't show, but costs
    // a frame of pixels.
    const write = (scene: Scene.Frame, layers?: Svg.Layers) =>
      Svg.render({
        scene,
        fonts: assets.fonts,
        hrefs: placeholders(assets),
        ...(layers === undefined ? {} : { layers }),
        backend: "resvg",
      })
    const asRendered = Svg.resolveLayers({
      scene: built.value,
      fonts: assets.fonts,
      sources: new Map([...assets.sources.keys()].map((key) => [key, idle])),
      draw: (scene, layers) => write(scene, layers).pipe(Effect.as(new Uint8Array(scene.width * scene.height * 4))),
      register: () => Effect.succeed(""),
    }).pipe(Effect.flatMap((layers) => write(built.value, layers)))
    const unreached = yield* write(built.value).pipe(
      Effect.catchTag("OutOfReachError", () => asRendered),
      Effect.as(undefined),
      Effect.catchTag("OutOfReachError", Effect.succeed),
      // What else stops writing it, a name it doesn't declare, is found below.
      Effect.orElseSucceed(() => undefined),
    )
    if (unreached !== undefined) {
      const id = `${unreached._tag}:${unreached.node}`
      const seen = broken.get(id)
      if (seen === undefined) {
        const { code, message } = problemOf(unreached.inFrame(Composition.FrameIndex.make(frame)))
        broken.set(id, { firstFrame: frame, frames: 1, code, message })
      } else seen.frames++
    }
    // The picture, as the renderer lays it out: each finding once for a node, its text and its shot.
    const laid = Svg.layout(built.value, assets.fonts)
    const shot = shotAt(frame)
    for (const found of pictureOf(laid, before, whole, safe)) {
      const id = `${found.code}|${found.node}|${found.text ?? ""}|${shot ?? ""}`
      const seen = picture.get(id)
      if (seen === undefined) {
        picture.set(id, {
          ...found,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: frame,
          lastFrame: frame,
          frames: 1,
        })
      } else {
        seen.lastFrame = frame
        seen.frames++
      }
    }
    before = new Map(laid.flatMap(({ node, text }) => (text?.lines === undefined ? [] : [[node, text.lines]])))
    // Each name once a frame.
    const named = new Map(
      references(built.value.root).map((reference) => [`${reference.kind}:${reference.key}`, reference]),
    )
    for (const [id, { kind, key }] of named) {
      if (declared[kind].has(key)) continue
      const seen = undeclared.get(id)
      if (seen === undefined) {
        undeclared.set(id, { kind, key, firstFrame: frame, lastFrame: frame, frames: 1, message: declare[kind](key) })
      } else {
        seen.lastFrame = frame
        seen.frames++
      }
    }
  }
  const report: Report = {
    frames: prepared.video.durationInFrames,
    undeclared: [...undeclared.values()],
    broken: [...broken.values()],
    picture: [...picture.values()],
  }
  return report
})

/** `corte check` found something: its report is out already. */
export class CheckFailed extends Schema.TaggedError<CheckFailed>()("CheckFailed", {
  message: Schema.String,
  /** Its report is out already: say nothing more on stdout. */
  reported: Schema.Literal(true),
}) {}
