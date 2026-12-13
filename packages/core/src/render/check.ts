import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Inspectable from "effect/Inspectable"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import type { Timing } from "../internal/timeline.ts"
import type { Bounds as Box } from "./geometry.ts"
import * as Film from "../internal/film-value.ts"
import * as Tiles from "../internal/tiles.ts"
import * as FilmInternal from "../internal/film-impl.ts"
import * as Moment from "../moment.ts"
import * as FilmSound from "../internal/film-sound.ts"
import * as Nests from "../internal/nests.ts"
import type * as Movie from "./movie.ts"
import * as MovieInternal from "../internal/movie.ts"
import * as Clips from "../internal/footage-clip.ts"
import type * as Scene from "../scene.ts"
import * as Shots from "../internal/shots.ts"
import * as Layers from "./layers.ts"
import * as Layout from "./layout.ts"
import * as Inspect from "./inspect.ts"

// Findings are grouped by what went wrong. They may recur after a gap.
interface Affected {
  readonly firstFrame: Film.FrameIndex
  readonly lastFrame: Film.FrameIndex
  readonly frames: number
}

type Occurrence = Affected & { readonly message: string }

interface Reference {
  readonly kind: "font" | "image" | "video" | "source" | "filter"
  readonly key: string
}

type Undeclared = Reference & Occurrence & { readonly severity: "error"; readonly code: "undeclared_asset" }
type Broken<E> = Occurrence & {
  readonly severity: "error"
  readonly code: "frame_failed"
  /** The first failure in this group, including defects thrown by a view. */
  readonly cause: Cause.Cause<E | Film.FrameError>
}

interface Placement {
  /** The node path in Movie.inspect on the first affected frame. */
  readonly node: string
  /** For a texture input, the owner and the coordinate system of the box. */
  readonly texture?: Movie.InspectedNode["texture"]
  readonly box: Box
  readonly message: string
}

type FontError = Omit<Placement, "box"> & {
  readonly code: "text_without_font"
  readonly severity: "error"
  readonly text: string
  /** Absent when a mask or a clip prevents measurement. */
  readonly box?: Box
}

type PictureError =
  | FontError
  | (Placement & { readonly severity: "error" } & (
        | { readonly code: "layout_error" }
        | { readonly code: "text_overflow"; readonly text: string }
      ))

type PictureWarning = Placement & { readonly severity: "warning" } & (
    | { readonly code: "layout_overflow" | "text_cut" | "layout_ignored" | "aspect_lost"; readonly within?: Box }
    | {
        readonly code: "text_off_frame" | "text_off_safe_area" | "text_off_texture"
        readonly text: string
        readonly within: Box
      }
    | { readonly code: "text_missing_glyphs"; readonly text: string; readonly missing: ReadonlyArray<string> }
    | { readonly code: "svg_font_missing"; readonly asset: string; readonly missing: ReadonlyArray<string> }
  )

type InShot = Occurrence & { readonly shot?: string }
type Finding = InShot & (PictureError | PictureWarning)

/**
 * A problem that fails a check. Narrow on `code` to read its details.
 *
 * - `undeclared_asset` names the asset's kind and key.
 * - `frame_failed` keeps the first Effect cause for the reported message.
 * - `layout_error`, `text_overflow` and `text_without_font` name the node and,
 *   where measurable, its box in frame pixels or texture pixels.
 *   Both text errors carry the text itself.
 *
 * The shot key is absent during a blend between shots.
 *
 * @category checking
 */
export type CheckError<E = never> = Undeclared | Broken<E> | (InShot & PictureError)

/**
 * A clip `Footage.play` placed whose picture and sound came apart, a warning:
 *
 * - `footage_unseen`: its sound is heard, as the mix plays it, the fades of its role and of the master included, and no
 *   frame draws its video while it plays, as when the shot's view never draws the clip with
 *   `h.video.clip`; or a nest is heard and no frame draws the clip `Footage.play` placed it with.
 * - `footage_silent`: past where its sound ended, a frame draws its picture moving on as it was
 *   placed, and no clip of the video plays then, as when a shot holds to `clip.end` after
 *   `clip.stop`. It moves: the frame next to it is drawn as placed too, so a still of the video
 *   that falls on the same time once isn't reported, nor a picture held on its last frame, as
 *   past a clip's end.
 *
 * A clip is a sound the timing marks as `footage`, as `Footage.play` places it; a sound file or a
 * synth played with a video's name isn't one. It's drawn when any frame of its video is drawn while
 * it plays. A nest's clips are watched in the nest's own time and frames, as `--nest` checks it,
 * however the film places it; a time past a video's last frame holds that frame, and doesn't move.
 */
type ClipTime = Affected & {
  /** The sound interval in seconds and its shot in the same film. */
  readonly start: number
  readonly end: number
  readonly shot?: string
}

interface ClipWarning {
  readonly message: string
  readonly code: "footage_unseen" | "footage_silent"
  readonly severity: "warning"
  /** The video, by its name, or the nest, for a nest heard and never drawn. */
  readonly video: string
}

type FootageFinding = ClipWarning & ClipTime

/**
 * A warning about a picture or clip. Narrow on `code` to read its details.
 *
 * - `layout_overflow`, `layout_ignored`, `aspect_lost` and `text_cut` describe
 *   what layout placed outside a box, ignored, resized or truncated.
 * - `text_off_frame`, `text_off_safe_area` and `text_off_texture` compare still
 *   text to the edges in `within`. A moving entrance is ignored.
 * - `text_missing_glyphs` and `svg_font_missing` list missing characters or fonts.
 * - `footage_unseen` means a clip is heard without its picture. `footage_silent`
 *   means its picture keeps moving after the sound stops.
 *
 * For footage with a `nest`, `local` names the affected frames, shot and sound
 * interval in that nested film. Read it with `Film.nestOf(prepared, warning.nest)`.
 *
 * @category checking
 */
export type CheckWarning =
  | (InShot & PictureWarning)
  | FootageFinding
  | (ClipWarning & { readonly nest: string; readonly local: ClipTime })

/**
 * The first film frame checked and the number checked. Each problem lists its
 * first and last affected frames (inclusive), how many frames were affected
 * even across gaps, and a message explaining what to change.
 *
 * @category checking
 */
export interface CheckReport<E = never> extends Movie.Span {
  readonly startFrame: Film.FrameIndex
  readonly durationInFrames: number
  readonly errors: ReadonlyArray<CheckError<E>>
  readonly warnings: ReadonlyArray<CheckWarning>
}

const Share = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 0.45 }))

/**
 * Shares of the picture to keep clear of text at each edge, from 0 to 0.45.
 * Top and bottom are fractions of its height, left and right of its width.
 *
 * @category checking
 */
export const SafeArea = Schema.Struct({ top: Share, right: Share, bottom: Share, left: Share })
export type SafeArea = typeof SafeArea.Type

/**
 * Check the whole film, one shot or a span of either.
 *
 * @category checking
 */
export interface CheckOptions<E = never, R = never> extends Movie.Selection {
  /** Warn when stationary text crosses these margins. A number sets the same share on all edges. Omit to skip this check. */
  readonly safeArea?: number | SafeArea
  /** Called with the number of frames checked, from zero through the selection's length. */
  readonly onProgress?: (frames: number) => Effect.Effect<void, E, R>
}

type Mutable<A> = { -readonly [K in keyof A]: A[K] }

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

// What brings text back in: wrapping narrows a line, but makes the text taller.
const remedy = (off: string) =>
  /left|right/.test(off) && !/top|bottom/.test(off)
    ? "move it in, or wrap it with maxWidth"
    : "move it in, or make it smaller"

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

/** A finding of one frame, and whether the text it's about was found so on the frame before as well. */
type Found = (PictureError | PictureWarning) & { readonly sinceBefore?: boolean }

/** Where text's lines are: what shows of them, inside the clips around them, and whole. */
interface Placed {
  readonly lines: Box
  readonly whole: Box
}

/** Where the lines of text were on the frame before: by the place in the tree, and by what they say. */
interface Before {
  readonly at: Map<string, Placed>
  readonly saying: Map<string, ReadonlyArray<Placed>>
}

/** What's wrong with one frame's picture, before it's gathered over frames. */
const pictureOf = (
  laid: ReadonlyArray<Movie.InspectedNode>,
  layout: Layout.Laid,
  before: Before,
  frame: Box,
  safe: Box | undefined,
  svg: (asset: Scene.AssetId) => { readonly missingFonts: ReadonlyArray<string>; readonly drawnIn: string } | undefined,
): ReadonlyArray<Found> => [...layoutOf(laid, layout), ...drawingOf(laid, before, frame, safe, svg)]

const layoutCodes = {
  overflow: "layout_overflow",
  cut: "text_cut",
  ignored: "layout_ignored",
  aspectLost: "aspect_lost",
} as const

/**
 * What layout found, where it put each node it names. A child that runs past its group is reported
 * by what of it shows there: nothing when a clip, a mask or a fade hides what runs past.
 */
const layoutOf = (
  laid: ReadonlyArray<Movie.InspectedNode>,
  { errors, findings }: Layout.Laid,
): ReadonlyArray<Found> => {
  if (errors.length === 0 && findings.length === 0) return []
  const byNode = new Map(laid.map((entry) => [entry.node, entry]))
  const nowhere = { left: 0, top: 0, right: 0, bottom: 0 }
  const at = (node: string): Box => {
    const entry = byNode.get(node)
    return entry?.place ?? entry?.box ?? nowhere
  }
  return [
    ...errors.map((error): Found => ({
      code: "layout_error",
      severity: "error",
      node: error.node,
      box: at(error.node),
      message: error.message,
    })),
    ...findings.flatMap((finding): ReadonlyArray<Found> => {
      const found = {
        code: layoutCodes[finding.kind],
        severity: "warning",
        node: finding.node,
        message: `${finding.at}: ${finding.detail}`,
      } as const
      const entry = byNode.get(finding.node)
      // What runs past its box and shows nothing, scaled to nothing or faded out, isn't seen to.
      if (finding.kind === "overflow" && entry?.box === undefined) return []
      if (finding.group !== undefined) {
        return entry?.box === undefined || entry.overflows === undefined
          ? []
          : [{ ...found, box: entry.box, within: entry.overflows }]
      }
      const text = entry?.text
      // Text whose lines run past its box, even at its smallest size: drawn where its lines reach.
      if (finding.kind === "overflow" && finding.group === undefined && text !== undefined) {
        return [
          { ...found, code: "text_overflow", severity: "error", text: text.text, box: text.whole ?? at(finding.node) },
        ]
      }
      return [{ ...found, box: at(finding.node) }]
    }),
  ]
}

/** What's wrong with what a frame draws, node by node. */
const drawingOf = (
  laid: ReadonlyArray<Movie.InspectedNode>,
  before: Before,
  frame: Box,
  safe: Box | undefined,
  svg: (asset: Scene.AssetId) => { readonly missingFonts: ReadonlyArray<string>; readonly drawnIn: string } | undefined,
) =>
  laid.flatMap(({ node, text, box, texture, asset }): ReadonlyArray<Found> => {
    // Text with no font measures nothing, so a clip around it leaves it no box: it's reported where
    // it would be, and fails the render all the same.
    if (text?.fontless === true) {
      const quoted = JSON.stringify(text.text.length > 40 ? `${text.text.slice(0, 39)}…` : text.text)
      return [
        {
          code: "text_without_font",
          severity: "error",
          node,
          text: text.text,
          box: box ?? text.whole ?? { left: 0, top: 0, right: 0, bottom: 0 },
          message: `Text ${quoted} at ${node} has no font: the film has no default font, and Google's Inter, which it would be set in, didn't download. Connect once to download Inter, or pass a font to .style({ font })`,
        },
      ]
    }
    if (box === undefined) return []
    const drawing = asset === undefined ? undefined : svg(asset)
    if (asset !== undefined && drawing !== undefined && drawing.missingFonts.length > 0) {
      const named = drawing.missingFonts.map((family) => `"${family}"`).join(", ")
      return [
        {
          code: "svg_font_missing",
          severity: "warning",
          node,
          box,
          missing: drawing.missingFonts,
          asset,
          message: `Image "${asset}" at ${node} sets text in ${named}, which none of the SVG’s fonts match, so it's drawn in "${drawing.drawnIn}" instead: pass a face by that name to Assets.image in { fonts: [...] }, its own file (Assets.font(${JSON.stringify(drawing.missingFonts[0])}, file)) or a Google face with its metrics ({ name: ${JSON.stringify(drawing.missingFonts[0])} }), or export the SVG's text as paths`,
        },
      ]
    }
    if (text === undefined) return []
    const quoted = JSON.stringify(text.text.length > 40 ? `${text.text.slice(0, 39)}…` : text.text)
    const found: Array<Found> = []
    if (text.fits === false) {
      found.push({
        code: "text_overflow",
        severity: "error",
        node,
        text: text.text,
        box,
        message: `Text ${quoted} at ${node} has a word wider than its box even at ${text.fontSize.toFixed(1)} px: shorten it, give it more room, or a smaller minFontSize`,
      })
    }
    if (text.missing !== undefined) {
      const characters = text.missing.map((character) => JSON.stringify(character)).join(", ")
      found.push({
        code: "text_missing_glyphs",
        severity: "warning",
        node,
        text: text.text,
        missing: text.missing,
        box,
        message: `Text ${quoted} at ${node} has ${characters}, which its fonts couldn't draw: they appear as an empty box or nothing. Use other characters, or pass a font to .style({ font }) that has them`,
      })
    }
    // The edges are about its lines, not the padding of a box around them. Only text that holds
    // still: one moving across the edge is on its way in or out. Whether it moves is told from its
    // lines whole: a clip can hold one edge of what shows still while the text moves.
    const { lines, whole } = text
    // Where it was the frame before: at the same place in the tree, as a counter that ticks is,
    // or saying the same in the same place, wherever the tree, which moves as what's around it comes
    // and goes, puts it now.
    if (lines === undefined || whole === undefined) return found
    const still = (placed: Placed) => holds(placed.whole, whole)
    const at = before.at.get(node)
    const previous = (at !== undefined && still(at) ? at : (before.saying.get(text.text) ?? []).find(still))?.lines
    if (previous === undefined) return found
    const shown = (box: Box, within: Box) =>
      box.right > within.left && box.left < within.right && box.bottom > within.top && box.top < within.bottom
    if (texture !== undefined) {
      // A texture cuts what it draws at its edges, wherever a source puts it on the frame.
      const edges = { left: 0, top: 0, right: texture.width, bottom: texture.height }
      const off = past(lines, edges)
      if (off === "") return found
      const sinceBefore = past(previous, edges) !== ""
      // Wholly outside, it was most likely laid out for another size: the frame's.
      const shows = lines.right > 0 && lines.left < texture.width && lines.bottom > 0 && lines.top < texture.height
      const where = `in texture "${texture.name}" (${texture.width}×${texture.height}) of the pixels at ${texture.node}`
      found.push({
        code: "text_off_texture",
        severity: "warning",
        node,
        text: text.text,
        box: lines,
        within: edges,
        sinceBefore,
        message: shows
          ? `Text ${quoted} at ${node}, ${where}, runs past its ${off}: move it in, make it smaller, or the texture bigger`
          : `Text ${quoted} at ${node}, ${where}, lies wholly outside it, so it doesn't show: a texture's contents are laid out in its own ${texture.width}×${texture.height} pixels, from its top-left corner, as Video.Size inside it says`,
      })
      return found
    }
    const onFrame = past(lines, frame)
    const onScreen = shown(lines, frame)
    if (onFrame !== "" && onScreen) {
      found.push({
        code: "text_off_frame",
        severity: "warning",
        node,
        text: text.text,
        box: lines,
        within: frame,
        sinceBefore: past(previous, frame) !== "" && shown(previous, frame),
        message: `Text ${quoted} at ${node} runs past the frame's ${onFrame}: ${remedy(onFrame)}`,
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
          sinceBefore: past(previous, safe) !== "" && shown(previous, frame),
          message: `Text ${quoted} at ${node} runs past the safe area's ${offSafe}: ${remedy(offSafe)}`,
        })
      }
    }
    return found
  })

/**
 * Every font, image, video, source and filter a node draws with, inputs to sources and masks
 * included.
 */
const references = (node: Scene.Node): ReadonlyArray<Reference> => [
  ...Tiles.of(node).flatMap((tile) => tile.children.flatMap(references)),
  ...ownReferences(node),
]
const ownReferences = (node: Scene.Node): ReadonlyArray<Reference> => {
  switch (node._tag) {
    case "Group":
      return [
        ...(node.layer?.filters ?? []).map(({ filter }) => ({ kind: "filter" as const, key: filter })),
        ...[...(node.mask ?? []), ...node.children].flatMap(references),
      ]
    case "Text":
    case "TextPath": {
      const families = [node.family, ...(node._tag === "Text" ? (node.runs ?? []).map((run) => run.family) : [])]
      return families.flatMap((key) => (key === undefined ? [] : [{ kind: "font" as const, key }]))
    }
    case "Image":
      return [{ kind: "image", key: node.asset }]
    case "Video":
      return [{ kind: "video", key: node.asset }]
    case "Instances":
      return node.inputs.flatMap((input) => input.children.flatMap(references))
    case "Pixels":
      return [
        { kind: "source", key: node.source },
        ...(node.inputs ?? []).flatMap((input) => input.children.flatMap(references)),
      ]
    default:
      return []
  }
}

/** A clip `corte check` watches: where it's placed, and what the frames showed of it. */
interface Watched {
  readonly video: string
  /** Where its sound plays, in seconds: to where it ended, stopped or not. */
  readonly start: number
  readonly end: number
  /** Its mapping, carried on past its end, as a picture drawn from where it was placed shows it. */
  readonly placed: Clips.Clip
  /** Whether its video has sound. */
  readonly sounds: boolean
  /** How loud it plays at a moment, in flicks, as the mix plays it: its gain, and the fades of its role and of the master. */
  readonly loudness: (flicks: number) => number
  /** The frames its sound is heard on. */
  readonly on: Array<number>
  /** How many of them draw its video. */
  drawn: number
  /** The frames that draw its video at the time its mapping, carried on, gives. */
  readonly placedOn: Set<number>
  /** Those of them past its end, with no clip of the video on them. */
  readonly past: Array<number>
}

/** The videos a frame draws, by name, and the time into each it shows. */
const videosIn = (node: Scene.Node): ReadonlyArray<{ readonly asset: string; readonly time: number }> => [
  ...Tiles.of(node).flatMap((tile) => tile.children.flatMap(videosIn)),
  ...ownVideos(node),
]
const ownVideos = (node: Scene.Node): ReadonlyArray<{ readonly asset: string; readonly time: number }> => {
  switch (node._tag) {
    case "Group":
      return [...(node.mask ?? []), ...node.children].flatMap(videosIn)
    case "Video":
      return [{ asset: node.asset, time: node.time }]
    case "Instances":
    case "Pixels":
      return (node.inputs ?? []).flatMap((input) => input.children.flatMap(videosIn))
    default:
      return []
  }
}

/** The shot each frame is in, by the key `--shot` takes, but none while a transition blends two. */
const shotsOf =
  (prepared: Film.Prepared<unknown>) =>
  (frame: number): string | undefined => {
    return prepared.shots.some(({ transition }) => transition !== undefined && Shots.contains(transition, frame))
      ? undefined
      : Shots.shotAt(prepared.shots, frame)?.key
  }

/**
 * Watches the clips `Footage.play` placed in a cut, the film's or a nest's, in its own time: each by
 * its video's sound, which the timing marks as footage. Each frame, what's heard and drawn of each
 * clip, and its picture drawn as it was placed past where its sound ended, with no clip of the video
 * playing then; at the end, what came apart.
 */
const watchFootage = (prepared: Film.Prepared<unknown>, nest: string | undefined) => {
  const { assets } = prepared
  const fps = prepared.video.fps
  const shotAt = shotsOf(prepared)
  const decoded = new Map<string, { readonly frames: number; readonly heard: boolean }>(
    [...assets.videos.values()].map(({ id, frames, sound }) => [id, { frames, heard: sound !== undefined }]),
  )
  const { timing } = prepared.layout
  const seen = timing.sounds.flatMap((placed): ReadonlyArray<Watched> =>
    placed.footage === true
      ? [
          {
            video: placed.sound,
            start: Moment.toSeconds(placed.start),
            end: Moment.toSeconds(placed.end),
            placed: {
              video: placed.sound,
              start: placed.start,
              end: Moment.add(placed.start, Duration.days(1)),
              from: placed.from,
              rate: placed.rate ?? 1,
            },
            sounds: decoded.get(placed.sound)?.heard === true,
            loudness: FilmSound.gainOf(timing, placed),
            on: [],
            drawn: 0,
            placedOn: new Set(),
            past: [],
          },
        ]
      : [],
  )
  const playsOn = (clip: { readonly start: number; readonly end: number }, frame: number) =>
    clip.start < (frame + 1) / fps - 1e-9 && clip.end > frame / fps + 1e-9
  // The nests this cut plays, each placement by the sounds and lines heard through it, its nests'
  // included: heard on a frame one of them plays on and the cut turns its role up on, and drawn on a
  // frame whose picture, before nests are drawn into it, names the nest.
  const nests = new Map<
    string,
    { readonly name: string; start: number; end: number; readonly on: Set<number>; drawn: number }
  >()
  const layout = prepared.layout
  // Each sound and line of a cut, as loud as the cut plays it at a moment of its own time: its gain,
  // its voice's, its group's, its role's and the cut's master's.
  const heardIn = (cut: Timing) =>
    [...cut.sounds, ...cut.lines.map((line) => ({ ...line, role: "dialogue" as const }))].flatMap((placed) =>
      FilmSound.unheard(placed)
        ? []
        : [
            {
              start: placed.start,
              end: placed.ringsTo ?? placed.end,
              role: placed.role,
              own: FilmSound.gainOf(cut, placed),
            },
          ],
    )
  const heardThrough = timing.nests.flatMap((placed, index) => {
    const inner = layout.nests.get(placed.nest)
    if (inner === undefined || FilmSound.unheard(placed)) return []
    return Nests.heardIn(inner.timing, layout.nests, heardIn, (within) => !FilmSound.unheard(within)).flatMap(
      ({ start, end, role, own, through = [] }) => {
        const at = Nests.playedThrough(placed, start, end, timing.end)
        if (at === undefined) return []
        // Through each placement down to the sound, outermost first: each as loud as the cut
        // that places it plays it, then the sound as its own cut plays it.
        const chain = [{ placed, cut: timing }, ...through].map((step) => ({
          ...step,
          gain: FilmSound.gainOf(step.cut, { start: step.placed.start, gain: step.placed.gain, role }),
        }))
        const loudness = (flicks: number) => {
          let moment = Moment.fromFlicksUnsafe(Math.round(flicks))
          let gain = 1
          for (const step of chain) {
            gain *= step.gain(moment.flicks)
            moment = Nests.toNest(step.placed, moment)
          }
          return gain * own(moment.flicks)
        }
        return [
          {
            nest: placed.nest,
            placement: String(index),
            start: Moment.toSeconds(at.start),
            end: Moment.toSeconds(at.end),
            loudness,
          },
        ]
      },
    )
  })
  for (const { nest: name, placement, start, end } of heardThrough) {
    const known = nests.get(placement)
    if (known === undefined) nests.set(placement, { name, start, end, on: new Set(), drawn: 0 })
    else {
      known.start = Math.min(known.start, start)
      known.end = Math.max(known.end, end)
    }
  }
  // Where the video has more to show: before its last frame, which a time past it holds, as the
  // decoder does.
  const moves = (video: string, time: number) =>
    Math.floor(time * fps + 1e-6) < (decoded.get(video)?.frames ?? Number.POSITIVE_INFINITY) - 1
  const frame = (frame: number, root: Scene.Node, unnested: Scene.Node | undefined) => {
    if (unnested !== undefined) {
      const named = new Set(videosIn(unnested).map(({ asset }) => asset))
      for (const through of heardThrough) {
        const nest = nests.get(through.placement)
        if (nest === undefined || !playsOn(through, frame) || nest.on.has(frame)) continue
        if (through.loudness(Math.max(through.start, frame / fps) * Moment.flicksPerSecond) <= 0) continue
        nest.on.add(frame)
        if (named.has(through.nest)) nest.drawn++
      }
    }
    const drawnNow = videosIn(root)
    const now = { at: Moment.fromFrameUnsafe(frame, fps), fps }
    for (const clip of seen) {
      const times = drawnNow.flatMap(({ asset, time }) => (asset === clip.video ? [time] : []))
      if (times.length === 0) {
        if (playsOn(clip, frame)) clip.on.push(frame)
        continue
      }
      const placed = Clips.timeAt(clip.placed, now)
      const asPlaced = moves(clip.video, placed) && times.some((time) => Math.abs(time - placed) < 1e-6)
      if (asPlaced) clip.placedOn.add(frame)
      if (playsOn(clip, frame)) {
        clip.on.push(frame)
        clip.drawn++
      } else if (
        asPlaced &&
        frame / fps + 1e-9 >= clip.end &&
        !seen.some((other) => other.video === clip.video && playsOn(other, frame))
      ) {
        clip.past.push(frame)
      }
    }
  }
  const nestFindings = (): ReadonlyArray<FootageFinding> =>
    [...nests.values()].flatMap(({ name, start, end, on, drawn }) => {
      const frames = [...on].sort((a, b) => a - b)
      const [first, last] = [frames[0], frames.at(-1)]
      if (drawn > 0 || first === undefined || last === undefined) return []
      const shot = shotAt(first)
      return [
        {
          code: "footage_unseen" as const,
          severity: "warning" as const,
          video: name,
          start,
          end,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: Film.FrameIndex.make(first),
          lastFrame: Film.FrameIndex.make(last),
          frames: frames.length,
          message: `The nest "${name}" is heard from ${start.toFixed(3)} s to ${end.toFixed(3)} s${nest === undefined ? "" : ` of the nest "${nest}"`}, and no frame draws it: return the clip Footage.play(${name}) gave from the shot and draw it with h.video.clip(clip, h.reads.time)`,
        },
      ]
    })
  const clipFindings = (): ReadonlyArray<FootageFinding> =>
    seen.flatMap(({ video, start, end, sounds, loudness, on, drawn, placedOn, past }) => {
      // Heard: on a frame it plays on, as loud as the mix plays it there, the fades of its role and of the master included.
      const heard = sounds && on.some((frame) => loudness(Math.max(start, frame / fps) * Moment.flicksPerSecond) > 0)
      // Moving: a frame drawn as placed next to another, as a still drawn once at the same time isn't.
      const silent = past.filter((frame) => placedOn.has(frame - 1) || placedOn.has(frame + 1))
      const at = `"${video}" plays from ${start.toFixed(3)} s to ${end.toFixed(3)} s${nest === undefined ? "" : ` of the nest "${nest}"`}`
      const found: Array<FootageFinding> = []
      const [first, last] = [on[0], on.at(-1)]
      if (heard && drawn === 0 && first !== undefined && last !== undefined) {
        const shot = shotAt(first)
        found.push({
          code: "footage_unseen",
          severity: "warning",
          video,
          start,
          end,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: Film.FrameIndex.make(first),
          lastFrame: Film.FrameIndex.make(last),
          frames: on.length,
          message: `${at}, heard, and no frame draws it: return the clip Footage.play gave from ${nest === undefined ? "the shot" : "the nest's shot"} and draw it with h.video.clip(clip, h.reads.time); for its sound alone, declare the file with Assets.sound and play it with Sound.play`,
        })
      }
      const [from, to] = [silent[0], silent.at(-1)]
      if (from !== undefined && to !== undefined) {
        const shot = shotAt(from)
        found.push({
          code: "footage_silent",
          severity: "warning",
          video,
          start,
          end,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: Film.FrameIndex.make(from),
          lastFrame: Film.FrameIndex.make(to),
          frames: silent.length,
          message: `${at}, where its sound ends, and its picture plays on past it as it was placed, without its sound, as when it's stopped: end the shot where it ends, with yield* clip.ended, or play the rest as another clip, with gain: 0 for no sound`,
        })
      }
      return found
    })
  const findings = (): ReadonlyArray<FootageFinding> => [...clipFindings(), ...nestFindings()]
  /** Whether a frame's picture before nests are drawn into it is needed: only for a cut that plays nests. */
  const playsNests = nests.size > 0
  return { frame, findings, playsNests }
}

/** A frame's picture before the nests it draws are drawn into it, for a cut that plays nests: none when it fails, as the check names it. */
const unnestedAt = <E>(
  prepared: Film.Prepared<E>,
  footage: { readonly playsNests: boolean },
  frame: number,
): Effect.Effect<Scene.Node | undefined> => {
  return !footage.playsNests
    ? Effect.undefined
    : prepared[FilmInternal.UnnestedId](Film.FrameIndex.make(frame)).pipe(
        Effect.map(({ root }): Scene.Node | undefined => root),
        Effect.orElseSucceed(() => undefined),
      )
}

/** A half-open time window in flicks. */
interface FlickWindow {
  readonly from: number
  readonly to: number
}

/** A half-open frame span `[startFrame, endFrame)`. */
interface FrameSpan {
  readonly startFrame: number
  readonly endFrame: number
}

/**
 * The nests placed over `[startFrame, endFrame)`, mapped to the local flick windows of each nest
 * played during that span, including nests placed inside other nests.
 */
const activeNests = (
  prepared: Film.Prepared<unknown>,
  startFrame: number,
  endFrame: number,
): ReadonlyMap<string, ReadonlyArray<FlickWindow>> => {
  const layout = prepared.layout
  const { fps } = prepared.video
  const found = new Map<string, Array<FlickWindow>>()
  const walk = (timing: Timing, from: number, to: number, around: ReadonlyArray<Timing>) => {
    for (const placed of timing.nests) {
      const inner = layout.nests.get(placed.nest)
      if (inner !== undefined && around.includes(inner.timing)) continue
      const window = Nests.heardWindow(placed, from, to, timing.end)
      if (window === undefined) continue
      const windows = found.get(placed.nest)
      if (windows === undefined) found.set(placed.nest, [window])
      else windows.push(window)
      if (inner !== undefined) walk(inner.timing, window.from, window.to, [...around, inner.timing])
    }
  }
  walk(layout.timing, Moment.fromFrameUnsafe(startFrame, fps).flicks, Moment.fromFrameUnsafe(endFrame, fps).flicks, [
    layout.timing,
  ])
  return found
}

/** Merges flick windows into sorted, non-overlapping frame spans clamped to `[0, durationInFrames)`. */
const frameSpans = (
  windows: ReadonlyArray<FlickWindow>,
  fps: Moment.FrameRate,
  durationInFrames: number,
): ReadonlyArray<FrameSpan> => {
  const epsilon = 1e-9 * fps
  const spans = windows
    .flatMap(({ from, to }): ReadonlyArray<FrameSpan> => {
      const startFrame = Math.max(0, Math.floor((from / Moment.flicksPerSecond) * fps + epsilon))
      const endFrame = Math.min(durationInFrames, Math.ceil((to / Moment.flicksPerSecond) * fps - epsilon))
      return endFrame > startFrame ? [{ startFrame, endFrame }] : []
    })
    .sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame)
  const merged: Array<FrameSpan> = []
  for (const span of spans) {
    const last = merged.at(-1)
    if (last !== undefined && span.startFrame <= last.endFrame) {
      merged[merged.length - 1] = { startFrame: last.startFrame, endFrame: Math.max(last.endFrame, span.endFrame) }
    } else {
      merged.push(span)
    }
  }
  return merged
}

/** The footage of a nest, watched over its own frames, in its own time: one that fails to build is skipped, as the film's check names it. */
const nestFootage = Effect.fnUntraced(function* <E>(
  prepared: Film.Prepared<E>,
  name: string,
  spans: ReadonlyArray<FrameSpan> = [{ startFrame: 0, endFrame: prepared.video.durationInFrames }],
) {
  const footage = watchFootage(prepared, name)
  for (const { startFrame, endFrame } of spans) {
    for (let frame = startFrame; frame < endFrame; frame++) {
      const built = yield* Effect.exit(prepared.sceneAt(Film.FrameIndex.make(frame)))
      if (Exit.isSuccess(built)) footage.frame(frame, built.value.root, yield* unnestedAt(prepared, footage, frame))
      else if (Cause.hasInterrupts(built.cause)) return yield* Effect.interrupt
    }
  }
  return footage
    .findings()
    .map(({ code, severity, video, message, ...local }) => ({ code, severity, video, message, nest: name, local }))
})

const declare = {
  font: (key: string) => `Font "${key}" isn't declared: set the face with .style({ font }), under "${key}"`,
  image: (key: string) => `Image "${key}" is missing: draw the file with h.image.source`,
  video: (key: string) =>
    `Video "${key}" is missing: draw the file with h.video.source or a playing clip with h.video.clip`,
  source: (key: string) =>
    `Source of pixels "${key}" isn't declared: use the source’s .with(params) in h.pixels.source`,
  filter: (key: string) => `Filter "${key}" isn't declared: use the filter’s .with(params) in the layer`,
} as const

/**
 * Check each frame without drawing pixels, as `corte check` does. Frames that
 * fail to build are collected in `errors` so other frames can still be checked.
 * An invalid shot, span or safe area fails the Effect. The optional progress
 * callback passes its errors and service requirements through to the caller.
 *
 * ```ts
 * import { Effect } from "effect"
 * import { Film, Movie } from "corte-video"
 *
 * export const checkIntro = Effect.fn(function* <E>(prepared: Film.Prepared<E>) {
 *   const report = yield* Movie.check(prepared, { shot: "Intro", safeArea: 0.05 })
 *   return report.errors.map((error) => [error.firstFrame, error.message])
 * })
 * ```
 *
 * @category checking
 */
export const check = Effect.fn("Movie.check")(function* <E, E2 = never, R = never>(
  prepared: Film.Prepared<E>,
  options: CheckOptions<E2, R> = {},
): Effect.fn.Return<CheckReport<E>, E2 | Film.FrameError | Schema.SchemaError, R> {
  const selected = yield* MovieInternal.select(prepared, { shot: options.shot, span: options.span })
  const startFrame = selected?.startFrame ?? Film.FrameIndex.make(0)
  const durationInFrames = selected?.durationInFrames ?? prepared.video.durationInFrames
  const endFrame = startFrame + durationInFrames
  const { assets } = prepared
  const declared: Readonly<Record<Undeclared["kind"], { has(key: string): boolean }>> = {
    font: { has: (key) => Object.hasOwn(assets.fonts.families, key) },
    image: assets.images,
    video: assets.videos,
    source: assets.sources,
    filter: assets.filters,
  }
  const undeclared = new Map<string, Mutable<Undeclared>>()
  const broken = new Map<string, Mutable<Broken<E>>>()
  const recordFailure = (index: Film.FrameIndex, message: string, cause: Broken<E>["cause"]) => {
    const seen = broken.get(message)
    if (seen === undefined) {
      broken.set(message, {
        severity: "error",
        code: "frame_failed",
        firstFrame: index,
        lastFrame: index,
        frames: 1,
        message,
        cause,
      })
    } else {
      seen.lastFrame = index
      seen.frames++
    }
  }
  const picture = new Map<string, Mutable<Finding>>()
  const { width, height } = prepared.video
  const whole: Box = { left: 0, top: 0, right: width, bottom: height }
  const area =
    typeof options.safeArea === "number"
      ? { top: options.safeArea, right: options.safeArea, bottom: options.safeArea, left: options.safeArea }
      : options.safeArea
  const margins = area === undefined ? undefined : yield* Schema.decodeEffect(SafeArea)(area)
  const safe: Box | undefined =
    margins === undefined
      ? undefined
      : {
          left: width * margins.left,
          top: height * margins.top,
          right: width * (1 - margins.right),
          bottom: height * (1 - margins.bottom),
        }
  const shotAt = shotsOf(prepared)
  // An SVG's text is set when it loads: in the default font where it asks for one there isn't.
  const svgOf = (asset: Scene.AssetId) => {
    const image = assets.images.get(asset)
    return image?.type === "image/svg+xml"
      ? { missingFonts: image.missingFonts, drawnIn: image.fonts[0]?.face.family ?? "" }
      : undefined
  }
  const footage = watchFootage(prepared, undefined)
  // The pictures' natural sizes, which layout sizes them by.
  const sizes = Layout.sizesOf(assets)
  // Where the lines of each text were on the frame before, by the place in the tree and by what they
  // say, to tell text that holds still from text that moves.
  let before: Before = { at: new Map(), saying: new Map() }
  const checked = options.onProgress
  for (let frame = startFrame; frame < endFrame; frame++) {
    if (checked !== undefined) yield* checked(frame - startFrame)
    const index = Film.FrameIndex.make(frame)
    const built = yield* Effect.exit(prepared.sceneAt(index))
    if (Exit.isFailure(built)) {
      if (Cause.hasInterrupts(built.cause)) return yield* Effect.interrupt
      const failure = Cause.squash(built.cause)
      const message =
        Predicate.hasProperty(failure, "message") && typeof failure.message === "string"
          ? failure.message
          : Inspectable.toStringUnknown(failure)
      recordFailure(index, message, built.cause)
      before = { at: new Map(), saying: new Map() }
      continue
    }
    // The picture, as the renderer lays it out: what can't be laid out is found below, node by node.
    const layout = Layout.lay(built.value, assets.fonts, sizes)
    // A render can need a font before its text has measurable ink, for instance in a clipped mask.
    const stopped =
      layout.errors.length > 0
        ? undefined
        : yield* Layers.checkTextWithoutFont({
            scene: layout.frame,
            fonts: assets.fonts,
            filters: assets.filters,
          }).pipe(
            Effect.catchTag("TextWithoutFontError", (error) => Effect.succeed(error)),
            // An undeclared name is found below.
            Effect.orElseSucceed(() => undefined),
          )
    const laid = Inspect.nodes(layout, assets.fonts)
    // Text with no font is found in the picture, below, where the layout reaches it. Where it doesn't,
    // as text the layout passes by because it can't show, the render still stops on it: it's broken.
    const unreached =
      stopped?._tag === "TextWithoutFontError" &&
      laid.some(({ node, text }) => node === stopped.node && text?.fontless === true)
        ? undefined
        : stopped
    // The picture: each finding once for a node and its shot, missing characters once for the
    // characters, whatever text they're in, and an SVG's missing fonts once for the image, wherever
    // it's drawn.
    const shot = shotAt(frame)
    const findings = pictureOf(laid, layout, before, whole, safe, svgOf)
    const hidden: ReadonlyArray<Found> =
      unreached === undefined
        ? []
        : [
            {
              code: "text_without_font",
              severity: "error",
              node: unreached.node,
              text: unreached.text,
              message: unreached.inFrame(index).message,
            },
          ]
    const textures =
      findings.length === 0
        ? undefined
        : new Map(laid.flatMap(({ node, texture }) => (texture === undefined ? [] : [[node, texture] as const])))
    for (const { sinceBefore = false, ...found } of hidden.length === 0 ? findings : [...hidden, ...findings]) {
      const id = !("missing" in found)
        ? `${found.code}|${found.node}|${shot ?? ""}`
        : `${found.code}|${"asset" in found ? found.asset : ""}|${found.missing.join("\n")}|${shot ?? ""}`
      let seen = picture.get(id)
      // The same text the frame before at another place in the tree, which moves as what's around it
      // comes and goes: the same finding.
      // Missing characters are told apart by the characters, not the text: never moved.
      const moved =
        seen === undefined && "text" in found && !("missing" in found)
          ? [...picture].find(
              ([, earlier]) =>
                earlier.code === found.code &&
                "text" in earlier &&
                earlier.text === found.text &&
                earlier.shot === shot &&
                earlier.lastFrame === frame - 1,
            )
          : undefined
      if (moved !== undefined) {
        picture.delete(moved[0])
        picture.set(id, moved[1])
        seen = moved[1]
      }
      if (seen === undefined) {
        // Text that held still from the frame before, and was found so there too, in the same shot.
        const since = sinceBefore && frame > startFrame && shotAt(frame - 1) === shot ? frame - 1 : frame
        const texture = textures?.get(found.node)
        picture.set(id, {
          ...found,
          ...(texture === undefined ? {} : { texture }),
          ...(shot === undefined ? {} : { shot }),
          firstFrame: Film.FrameIndex.make(since),
          lastFrame: index,
          frames: frame - since + 1,
        })
      } else if (seen.lastFrame !== frame) {
        // Found twice in a frame, as two labels missing the same characters are, it's one frame.
        // Back after a gap, held still from the frame before in the same shot, it was there too.
        const back = sinceBefore && seen.lastFrame < frame - 1 && shotAt(frame - 1) === shot
        seen.lastFrame = index
        seen.frames += back ? 2 : 1
      }
    }
    before = { at: new Map(), saying: new Map() }
    for (const { node, text } of laid) {
      if (text?.lines === undefined || text.whole === undefined) continue
      const where = { lines: text.lines, whole: text.whole }
      before.at.set(node, where)
      before.saying.set(text.text, [...(before.saying.get(text.text) ?? []), where])
    }
    footage.frame(frame, built.value.root, yield* unnestedAt(prepared, footage, frame))
    // Each name once a frame.
    const named = new Map(
      references(built.value.root).map((reference) => [`${reference.kind}:${reference.key}`, reference]),
    )
    for (const [id, { kind, key }] of named) {
      if (declared[kind].has(key)) continue
      const seen = undeclared.get(id)
      if (seen === undefined) {
        undeclared.set(id, {
          severity: "error",
          code: "undeclared_asset",
          kind,
          key,
          firstFrame: index,
          lastFrame: index,
          frames: 1,
          message: declare[kind](key),
        })
      } else {
        seen.lastFrame = index
        seen.frames++
      }
    }
  }
  if (checked !== undefined) yield* checked(durationInFrames)
  const active = selected === undefined ? undefined : activeNests(prepared, startFrame, endFrame)
  const nests =
    active === undefined
      ? Shots.nestsOf(prepared).map(([name, nest]) => ({ name, nest, spans: undefined }))
      : Shots.nestsOf(prepared).flatMap(([name, nest]) => {
          const windows = active.get(name)
          if (windows === undefined) return []
          const spans = frameSpans(windows, nest.video.fps, nest.video.durationInFrames)
          return spans.length === 0 ? [] : [{ name, nest, spans }]
        })
  const errors: Array<CheckError<E>> = [...undeclared.values(), ...broken.values()]
  const warnings: Array<CheckWarning> = []
  for (const finding of [...picture.values()].sort((a, b) => a.firstFrame - b.firstFrame)) {
    if (finding.severity === "error") errors.push(finding)
    else warnings.push(finding)
  }
  warnings.push(...footage.findings())
  for (const { name, nest, spans } of nests) warnings.push(...(yield* nestFootage(nest, name, spans)))
  return { startFrame, durationInFrames, errors, warnings }
})
