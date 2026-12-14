import * as Cause from "effect/Cause"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Inspectable from "effect/Inspectable"
import * as Predicate from "effect/Predicate"
import * as Schema from "effect/Schema"
import { TextWithoutFontError } from "../assets/errors.ts"
import type { Timing } from "../film/timing.ts"
import type { Bounds as Box } from "../layout/geometry.ts"
import * as Film from "../film/value.ts"
import * as Traversal from "../scene/traversal.ts"
import * as Moment from "../moment.ts"
import * as FilmSound from "../audio/placements.ts"
import * as Nests from "../film/nest-placements.ts"
import type * as Movie from "./movie.ts"
import * as MovieInternal from "./plan.ts"
import * as PlaybackId from "../film/playback-id.ts"
import * as Clips from "../film/footage-clip.ts"
import type * as Scene from "../scene.ts"
import * as Shots from "../film/shots.ts"
import { overlaps } from "./text-overlap.ts"
import * as Layers from "./layers.ts"
import * as Layout from "../layout/layout.ts"
import * as Inspect from "../layout/inspect.ts"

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

interface CheckedLabel {
  readonly node: string
  readonly text: string
  /** Nearest enclosing view, when the label came from a view. */
  readonly view?: string
}

type PictureWarning = Placement & { readonly severity: "warning" } & (
    | (CheckedLabel & { readonly code: "text_overlap"; readonly other: CheckedLabel })
    | {
        readonly code: "layout_missing_size"
        readonly axis: Extract<Movie.LayoutFinding, { kind: "missingSize" }>["axis"]
      }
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
 * - `footage_unseen`: the clip has sound scheduled at positive gain and no frame references
 *   the placement while it plays. This checks the schedule and scene, before audio processing
 *   or rasterization. It cannot establish audibility or visibility.
 * - `footage_silent`: past where its sound ended, a frame draws its picture moving on as it was
 *   placed, as when a shot holds to `clip.end` after `clip.stop`. The frame next to it must
 *   be drawn as placed too, so a still of the video
 *   that falls on the same time once isn't reported, nor a picture held on its last frame, as
 *   past a clip's end.
 *
 * A clip is a sound the timing marks as `footage`, as `Footage.play` places it; a sound file or a
 * synth played with a video's name isn't one. A picture placed by hand can stand in for a clip when
 * only one placement of that video matches. A nest's clips are watched in the nest's own time
 * and frames, as `--nest` checks it, however the film places it.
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
  /** The name of the video or nest. */
  readonly video: string
  /** Which placement of that video or nest in this cut, as returned by Footage.play. */
  readonly playback: PlaybackId.Picture
}

type FootageFinding = ClipWarning & ClipTime

/**
 * A warning about a picture or clip. Narrow on `code` to read its details.
 *
 * - `layout_overflow`, `layout_ignored`, `aspect_lost` and `text_cut` describe
 *   what layout placed outside a box, ignored, resized or truncated.
 * - `layout_missing_size` names the `axis` with no source of size for a painted box.
 *   An explicit zero, such as the start of a growing bar, is a size.
 * - `text_off_frame`, `text_off_safe_area` and `text_off_texture` compare still
 *   lettering to the edges in `within`. A moving entrance is ignored. A span can
 *   inspect one adjacent frame on either side within its shot to detect motion.
 * - `text_overlap` names two labels whose isolated glyph masks share pixels, even in motion.
 *   On the first checked frame of each continuous overlap, `node`, `text`, `view` (when
 *   available) and `other` identify the pair and `box` bounds the shared pixels. Later
 *   changes of text within that interval keep its first values. Allow intentional overlaps
 *   with `h.group.allowTextOverlap(true).children(outgoing, incoming)`.
 * - `text_missing_glyphs` and `svg_font_missing` list missing characters or fonts.
 * - `footage_unseen` means a clip with sound scheduled has no picture reference. `footage_silent`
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
const holds = (before: Box, now: Box, changing: boolean) => {
  const same = (one: number, other: number) => Math.abs(one - other) < 1e-3
  return (
    same(before.top, now.top) &&
    same(before.bottom, now.bottom) &&
    (changing
      ? same(before.left, now.left) ||
        same(before.right, now.right) ||
        same(before.left + before.right, now.left + now.right)
      : same(before.left, now.left) && same(before.right, now.right))
  )
}

type Found = PictureError | PictureWarning

interface Positions {
  readonly at: Map<string, Inspect.Lettering>
  readonly saying: Map<string, Array<Inspect.Lettering>>
}

const stationary = (positions: Positions, neighbors: ReadonlyArray<Positions>) => (node: string) => {
  const now = positions.at.get(node)
  if (now === undefined) return undefined
  let matched = false
  for (const neighbor of neighbors) {
    const at = neighbor.at.get(node)
    const same = neighbor.saying.get(now.text)
    if (same?.some(({ whole }) => holds(whole, now.whole, false)) === true) return now.shown
    if (at !== undefined && at.text !== now.text && holds(at.layout, now.layout, true)) return now.shown
    if (at !== undefined || same !== undefined) matched = true
  }
  // With no other placement to compare, even a one-frame title can be cut.
  return matched ? undefined : now.shown
}

/** What's wrong with one frame's picture, before it's gathered over frames. */
const pictureOf = (
  laid: ReadonlyArray<Movie.InspectedNode>,
  layout: Layout.Laid,
  letters: (node: string) => Box | undefined,
  frame: Box,
  safe: Box | undefined,
  unavailable: string | undefined,
  svg: (asset: Scene.AssetId) => { readonly missingFonts: ReadonlyArray<string>; readonly drawnIn: string } | undefined,
): ReadonlyArray<Found> => [...layoutOf(laid, layout), ...drawingOf(laid, letters, frame, safe, unavailable, svg)]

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
      if (finding.kind === "missingSize") {
        return [
          {
            code: "layout_missing_size",
            severity: "warning",
            node: finding.node,
            box: at(finding.node),
            message: `${finding.at}: ${finding.detail}`,
            axis: finding.axis,
          },
        ]
      }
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
  letters: (node: string) => Box | undefined,
  frame: Box,
  safe: Box | undefined,
  unavailable: string | undefined,
  svg: (asset: Scene.AssetId) => { readonly missingFonts: ReadonlyArray<string>; readonly drawnIn: string } | undefined,
) =>
  laid.flatMap(({ node, text, box, texture, asset }): ReadonlyArray<Found> => {
    // Text with no font measures nothing, so a clip around it leaves it no box: it's reported where
    // it would be, and fails the render all the same.
    if (text?.fontless === true) {
      const error = new TextWithoutFontError({
        node,
        text: text.text,
        ...(unavailable === undefined ? {} : { unavailable }),
      })
      return [
        {
          code: "text_without_font",
          severity: "error",
          node,
          text: text.text,
          box: box ?? text.whole ?? { left: 0, top: 0, right: 0, bottom: 0 },
          message: error.message,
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
          message: `Image "${asset}" at ${node} sets text in ${named}, which none of the SVG’s fonts match, so it's drawn in "${drawing.drawnIn}" instead: pass a face by that name to Assets.image in { fonts: [...] }, its own file (Assets.font(${JSON.stringify(drawing.missingFonts[0])}, file)) or a font with matching metrics ({ name: ${JSON.stringify(drawing.missingFonts[0])} }), or export the SVG's text as paths`,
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
    // Fit uses the line advance. A cut or a safe-area violation concerns only visible lettering.
    const lines = letters(node)
    if (lines === undefined) return found
    const shown = (box: Box, within: Box) =>
      box.right > within.left && box.left < within.right && box.bottom > within.top && box.top < within.bottom
    if (texture !== undefined) {
      // A texture cuts what it draws at its edges, wherever a source puts it on the frame.
      const edges = { left: 0, top: 0, right: texture.width, bottom: texture.height }
      const off = past(lines, edges)
      if (off === "") return found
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
          message: `Text ${quoted} at ${node} runs past the safe area's ${offSafe}: ${remedy(offSafe)}`,
        })
      }
    }
    return found
  })

type VideoReference = Pick<Scene.Video, "asset" | "time" | "playback">

// Assets belong to the whole frame, but placement indices belong to one cut.
// When checking a nest on its own timeline we only need its local playbacks.
const scanFrame = (root: Scene.Node, named?: Map<string, Reference>): ReadonlyArray<VideoReference> => {
  const videos: Array<VideoReference> = []
  const add = (kind: Reference["kind"], key: string) => {
    named?.set(`${kind}:${key}`, { kind, key })
  }
  const font = (family: string) => add("font", family)
  Traversal.walk<"cut" | "assets">(root, "cut", (node, scope) => {
    switch (node._tag) {
      case "Group":
        for (const { filter } of node.layer?.filters ?? []) add("filter", filter)
        if (node.nestedPicture?.reference !== undefined) {
          if (scope === "cut") videos.push(node.nestedPicture.reference)
          return named === undefined ? undefined : "assets"
        }
        break
      case "Video":
        if (scope === "cut") videos.push(node)
        add("video", node.asset)
        break
      case "Image":
        add("image", node.asset)
        break
      case "Text":
      case "TextPath":
        Traversal.forEachFont(node, font)
        break
      case "Pixels":
        add("source", node.source)
        break
      case "Rect":
      case "Ellipse":
      case "Path":
      case "LinkedPath":
      case "Instances":
        break
    }
    return scope
  })
  return videos
}

/** A clip `corte check` watches: where it's placed, and what the frames showed of it. */
interface Watched {
  readonly playback: PlaybackId.Picture
  readonly video: string
  /** Where its sound plays, in seconds: to where it ended, stopped or not. */
  readonly start: number
  readonly end: number
  /** Its mapping, carried on past its end, as a picture drawn from where it was placed shows it. */
  readonly placed: Clips.Clip
  /** How loud it plays at a moment, in flicks, as the mix plays it: its gain, and the fades of its role and of the master. */
  readonly loudness: ((flicks: number) => number) | undefined
  /** Frames covered by the scheduled sound. */
  readonly on: Array<number>
  /** How many of them draw its video. */
  drawn: number
  /** The frames that draw its video at the time its mapping, carried on, gives. */
  readonly placedOn: Set<number>
  /** Those of them past its end, with no clip of the video on them. */
  readonly past: Array<number>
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
 * Compare the placements scheduled in this cut with references in its own scene.
 * The schedule includes changes in gain but does not evaluate inserts or the final mix.
 */
const watchFootage = (prepared: Film.Prepared<unknown>, nest: string | undefined) => {
  const { assets } = prepared
  const fps = prepared.video.fps
  const shotAt = shotsOf(prepared)
  const decoded = new Map<string, number>([...assets.videos.values()].map(({ id, frames }) => [id, frames]))
  const inputs = FilmSound.inputs(prepared.layout)
  const direct = new Map(
    inputs.flatMap((input) =>
      input.through === undefined && "sound" in input.placed && input.placed.footage === true
        ? [[input.placed, input] as const]
        : [],
    ),
  )
  const { timing } = prepared.layout
  const seen = timing.sounds.flatMap((placed, index): ReadonlyArray<Watched> => {
    if (placed.footage !== true) return []
    // Muted placements still have a picture to check for frames drawn after the clip ends.
    const input = direct.get(placed)
    return [
      {
        playback: PlaybackId.Sound.make({ index }),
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
        loudness: input === undefined ? undefined : FilmSound.gainThrough(input),
        on: [],
        drawn: 0,
        placedOn: new Set(),
        past: [],
      },
    ]
  })
  const playsOn = (clip: { readonly start: number; readonly end: number }, frame: number) =>
    clip.start < (frame + 1) / fps - 1e-9 && clip.end > frame / fps + 1e-9
  // Count a nest once per frame even when several inputs play through it.
  const nests = new Map<
    number,
    { readonly name: string; start: number; end: number; readonly on: Set<number>; drawn: number }
  >()
  const scheduledThrough = inputs.flatMap((input) => {
    const outer = input.through?.[0]
    if (outer === undefined) return []
    return [
      {
        nest: outer.placed.nest,
        placement: outer.playback.index,
        start: Moment.toSeconds(input.start),
        end: Moment.toSeconds(input.end),
        loudness: FilmSound.gainThrough(input),
      },
    ]
  })
  for (const { nest: name, placement, start, end } of scheduledThrough) {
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
    Math.floor(time * fps + 1e-6) < (decoded.get(video) ?? Number.POSITIVE_INFINITY) - 1
  const frame = (frame: number, drawnNow: ReadonlyArray<VideoReference>) => {
    for (const through of scheduledThrough) {
      const nest = nests.get(through.placement)
      if (nest === undefined || !playsOn(through, frame) || nest.on.has(frame)) continue
      if (through.loudness(Math.max(through.start, frame / fps) * Moment.flicksPerSecond) <= 0) continue
      nest.on.add(frame)
      if (
        drawnNow.some(
          ({ asset, playback }) =>
            asset === through.nest && playback?._tag === "Nest" && playback.index === through.placement,
        )
      ) {
        nest.drawn++
      }
    }
    const now = { at: Moment.fromFrameUnsafe(frame, fps), fps }
    for (const clip of seen) {
      const placed = Clips.timeAt(clip.placed, now)
      const matches = drawnNow.filter(({ asset, playback, time }) => {
        if (asset !== clip.video) return false
        if (playback !== undefined) return playback._tag === "Sound" && playback.index === clip.playback.index
        // A source timed by hand has no placement. Only credit an unambiguous mapping.
        return (
          Math.abs(time - placed) < 1e-6 &&
          !seen.some(
            (other) =>
              other !== clip &&
              other.video === asset &&
              playsOn(other, frame) &&
              Math.abs(Clips.timeAt(other.placed, now) - time) < 1e-6,
          )
        )
      })
      const asPlaced = moves(clip.video, placed) && matches.some(({ time }) => Math.abs(time - placed) < 1e-6)
      if (asPlaced) clip.placedOn.add(frame)
      if (playsOn(clip, frame)) {
        clip.on.push(frame)
        if (matches.length > 0) clip.drawn++
      } else if (
        asPlaced &&
        frame / fps + 1e-9 >= clip.end &&
        // An intentional continuation can carry the picture into a second, muted clip.
        !seen.some(
          (other) =>
            other.video === clip.video &&
            playsOn(other, frame) &&
            Math.abs(Clips.timeAt(other.placed, now) - placed) < 1e-6,
        )
      ) {
        clip.past.push(frame)
      }
    }
  }
  const nestFindings = (): ReadonlyArray<FootageFinding> =>
    [...nests].flatMap(([index, { name, start, end, on, drawn }]) => {
      const frames = [...on].sort((a, b) => a - b)
      const [first, last] = [frames[0], frames.at(-1)]
      if (drawn > 0 || first === undefined || last === undefined) return []
      const shot = shotAt(first)
      return [
        {
          code: "footage_unseen" as const,
          severity: "warning" as const,
          video: name,
          playback: PlaybackId.Nest.make({ index }),
          start,
          end,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: Film.FrameIndex.make(first),
          lastFrame: Film.FrameIndex.make(last),
          frames: frames.length,
          message: `The nest "${name}" (nest #${index + 1}) has sound scheduled from ${start.toFixed(3)} s to ${end.toFixed(3)} s${nest === undefined ? "" : ` of the nest "${nest}"`}, but no frame references this playback: return the clip Footage.play(${name}) gave from the shot and draw it with h.video.clip(clip, h.reads.time)`,
        },
      ]
    })
  const clipFindings = (): ReadonlyArray<FootageFinding> =>
    seen.flatMap(({ video, playback, start, end, loudness, on, drawn, placedOn, past }) => {
      const scheduled =
        loudness !== undefined &&
        on.some((frame) => loudness(Math.max(start, frame / fps) * Moment.flicksPerSecond) > 0)
      // Moving: a frame drawn as placed next to another, as a still drawn once at the same time isn't.
      const silent = past.filter((frame) => placedOn.has(frame - 1) || placedOn.has(frame + 1))
      const at = `"${video}" (sound #${playback.index + 1}) plays from ${start.toFixed(3)} s to ${end.toFixed(3)} s${nest === undefined ? "" : ` of the nest "${nest}"`}`
      const found: Array<FootageFinding> = []
      const [first, last] = [on[0], on.at(-1)]
      if (scheduled && drawn === 0 && first !== undefined && last !== undefined) {
        const shot = shotAt(first)
        found.push({
          code: "footage_unseen",
          severity: "warning",
          video,
          playback,
          start,
          end,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: Film.FrameIndex.make(first),
          lastFrame: Film.FrameIndex.make(last),
          frames: on.length,
          message: `${at} with sound scheduled, but no frame references this playback: return the clip Footage.play gave from ${nest === undefined ? "the shot" : "the nest's shot"} and draw it with h.video.clip(clip, h.reads.time); for its sound alone, declare the file with Assets.sound and play it with Sound.play`,
        })
      }
      const [from, to] = [silent[0], silent.at(-1)]
      if (from !== undefined && to !== undefined) {
        const shot = shotAt(from)
        found.push({
          code: "footage_silent",
          severity: "warning",
          video,
          playback,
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
  return { frame, findings }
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
      if (Exit.isSuccess(built)) footage.frame(frame, scanFrame(built.value.root))
      else if (Cause.hasInterrupts(built.cause)) return yield* Effect.interrupt
    }
  }
  return footage
    .findings()
    .map(({ code, severity, video, playback, message, ...local }) => ({
      code,
      severity,
      video,
      playback,
      message,
      nest: name,
      local,
    }))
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
 * Check each frame as `corte check` does. Test possible text overlaps with isolated glyph masks. Frames that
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
  const pairs = new Map<string, Mutable<Finding>>()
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
  // A selection limits what we report. Observe one neighbor on each side for motion, without
  // counting its progress, failures, missing assets or footage. Each frame is built only once.
  const observe = Effect.fnUntraced(function* (frame: number) {
    const built = yield* Effect.exit(prepared.sceneAt(Film.FrameIndex.make(frame)))
    if (Exit.isFailure(built)) {
      if (Cause.hasInterrupts(built.cause)) return yield* Effect.interrupt
      return { cause: built.cause }
    }
    const layout = Layout.lay(built.value, assets.fonts, sizes)
    const positions: Positions = { at: new Map(), saying: new Map() }
    const labels: Array<Inspect.Label> = []
    const laid = Inspect.nodes(
      layout,
      assets.fonts,
      undefined,
      (path, position) => {
        positions.at.set(path, position)
        const saying = positions.saying.get(position.text)
        if (saying === undefined) positions.saying.set(position.text, [position])
        else saying.push(position)
      },
      (label) => labels.push(label),
    )
    return { scene: built.value, layout, laid, positions, labels }
  })
  const checked = options.onProgress
  let previous =
    startFrame > 0 && shotAt(startFrame - 1) === shotAt(startFrame) ? yield* observe(startFrame - 1) : undefined
  let current = yield* observe(startFrame)
  for (let frame = startFrame; frame < endFrame; frame++) {
    if (checked !== undefined) yield* checked(frame - startFrame)
    const index = Film.FrameIndex.make(frame)
    const shot = shotAt(frame)
    const next =
      frame + 1 < endFrame || (frame + 1 < prepared.video.durationInFrames && shotAt(frame + 1) === shot)
        ? yield* observe(frame + 1)
        : undefined
    const built = current
    const neighbors = [
      ...(previous?.positions !== undefined && shotAt(frame - 1) === shot ? [previous.positions] : []),
      ...(next?.positions !== undefined && shotAt(frame + 1) === shot ? [next.positions] : []),
    ]
    previous = current
    if (next !== undefined) current = next
    if (built.cause !== undefined) {
      const failure = Cause.squash(built.cause)
      const message =
        Predicate.hasProperty(failure, "message") && typeof failure.message === "string"
          ? failure.message
          : Inspectable.toStringUnknown(failure)
      recordFailure(index, message, built.cause)
      continue
    }
    const { layout, laid, positions, scene } = built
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
    const findings = pictureOf(
      laid,
      layout,
      stationary(positions, neighbors),
      whole,
      safe,
      assets.fonts.unavailable,
      svgOf,
    )
    // Unlike an edge crossing, a collision can last just one frame of an entrance.
    // Keep a separate interval for each pair so a second entrance has its own frame to inspect.
    const contacts = yield* overlaps(built.labels, layout, assets, whole).pipe(
      Effect.catch((error) => {
        const message = `Could not check overlapping lettering: ${Inspectable.toStringUnknown(error.cause)}`
        recordFailure(index, message, Cause.die(error.cause))
        return Effect.succeed([])
      }),
    )
    for (const contact of contacts) {
      const { node, other, texture } = contact
      const key = JSON.stringify([shot, texture?.node, texture?.name, node, other.node, contact.view, other.view])
      const active = pairs.get(key)
      if (active !== undefined && active.lastFrame === frame - 1) {
        active.lastFrame = index
        active.frames++
      } else {
        const span = {
          ...contact,
          ...(shot === undefined ? {} : { shot }),
          firstFrame: index,
          lastFrame: index,
          frames: 1,
        }
        pairs.set(key, span)
        picture.set(`text_overlap|${key}|${frame}`, span)
      }
    }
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
    for (const found of hidden.length === 0 ? findings : [...hidden, ...findings]) {
      const id =
        found.code === "layout_missing_size"
          ? `${found.code}|${found.axis}|${found.node}|${shot ?? ""}`
          : !("missing" in found)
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
        const texture = textures?.get(found.node)
        picture.set(id, {
          ...found,
          ...(texture === undefined ? {} : { texture }),
          ...(shot === undefined ? {} : { shot }),
          firstFrame: index,
          lastFrame: index,
          frames: 1,
        })
      } else if (seen.lastFrame !== frame) {
        // Found twice in a frame, as two labels missing the same characters are, it's one frame.
        seen.lastFrame = index
        seen.frames++
      }
    }
    const named = new Map<string, Reference>()
    footage.frame(frame, scanFrame(scene.root, named))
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
