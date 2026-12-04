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
// them, at its frame; this lists them all at once.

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

/** What `corte check` found. */
export interface Report {
  readonly frames: number
  readonly undeclared: ReadonlyArray<Undeclared>
  readonly broken: ReadonlyArray<Broken>
}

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

/** Builds the Scene IR of each of a prepared composition's frames, and says what isn't declared. */
export const check = Effect.fnUntraced(function* <E>(prepared: Composition.Prepared<E>) {
  const { assets } = prepared
  const declared = {
    font: new Set(Object.keys(assets.fonts.families)),
    image: new Set<string>(assets.images.keys()),
    video: new Set<string>(assets.videos.keys()),
    source: new Set(assets.sources.keys()),
  }
  const undeclared = new Map<string, { -readonly [K in keyof Undeclared]: Undeclared[K] }>()
  const broken = new Map<string, { -readonly [K in keyof Broken]: Broken[K] }>()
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
  }
  return report
})

/** `corte check` found something: its report is out already. */
export class CheckFailed extends Schema.TaggedError<CheckFailed>()("CheckFailed", {
  message: Schema.String,
  /** Its report is out already: say nothing more on stdout. */
  reported: Schema.Literal(true),
}) {}
