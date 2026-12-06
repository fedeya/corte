import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"

// What is where, and when, in a picture or a video, for `corte find`: the moments a region of it
// changes, and where a text shows. Pure: the frames come in gray, as FFmpeg decoded them, with the
// times the file gives them, and the text as a reader of text read it. Times are the video's own,
// in seconds from its start, as `Footage.play`'s `from` and a clip's `at` take them.

/** A box in a picture's pixels, from its left and top edges to its right and bottom ones. */
export const Box = Schema.Struct({
  left: Schema.Finite,
  top: Schema.Finite,
  right: Schema.Finite,
  bottom: Schema.Finite,
})
export type Box = typeof Box.Type

const tenth = (value: number) => Math.round(value * 10) / 10
const thousandth = (value: number) => Math.round(value * 1000) / 1000

/** A box at a tenth of a pixel. */
export const rounded = ({ left, top, right, bottom }: Box): Box => ({
  left: tenth(left),
  top: tenth(top),
  right: tenth(right),
  bottom: tenth(bottom),
})

const regionParts = (text: string) => {
  const parts = text.split(",").map((part) => part.trim())
  const numbers = parts.map(Number)
  return parts.length === 4 && parts.every((part) => part !== "") && numbers.every(Number.isFinite)
    ? numbers
    : undefined
}

/** `left,top,right,bottom` in a picture's pixels, as `--region` takes it. */
export const RegionText = Schema.String.check(
  Schema.makeFilter((text) => {
    const numbers = regionParts(text)
    if (numbers === undefined) {
      return `A region is left,top,right,bottom in the picture's pixels, 0,0,470,1040; got "${text}"`
    }
    const [left = 0, top = 0, right = 0, bottom = 0] = numbers
    return (
      (right > left && bottom > top) ||
      `The region ${text} is empty: its right edge must be past its left, its bottom past its top`
    )
  }),
).pipe(
  Schema.decodeTo(
    Box,
    SchemaTransformation.transform({
      decode: (text: string): Box => {
        const [left = 0, top = 0, right = 0, bottom = 0] = regionParts(text) ?? []
        return { left, top, right, bottom }
      },
      encode: ({ left, top, right, bottom }: Box) => `${left},${top},${right},${bottom}`,
    }),
  ),
)

// --- Changes ------------------------------------------------------------------------------------

/** How far a gray level moves, of 255, before a pixel counts as changed: past a video's noise. */
export const levelStep = 24
/** How many pixels must change for a frame to count as changed: a cursor's blink is more. */
export const fewestPixels = 3

/** How one frame differs from the last that changed, in the scaled region FFmpeg gave. */
export interface Step {
  /** Pixels changed, of the scaled region's. */
  readonly changed: number
  /** Where they are, in the scaled region's pixels, when any are. */
  readonly box: Box | undefined
  /** The region's mean gray, from 0 (black) to 1 (white). */
  readonly brightness: number
}

/** The mean gray of a frame, from 0 to 1. */
export const brightnessOf = (gray: Uint8Array) => {
  let sum = 0
  for (const level of gray) sum += level
  return gray.length === 0 ? 0 : sum / gray.length / 255
}

/** How `next` differs from `previous`, two gray frames `width` pixels wide. */
export const step = (previous: Uint8Array, next: Uint8Array, width: number): Step => {
  let changed = 0
  let left = Infinity
  let top = Infinity
  let right = -Infinity
  let bottom = -Infinity
  for (let at = 0; at < next.length; at++) {
    if (Math.abs((next[at] ?? 0) - (previous[at] ?? 0)) <= levelStep) continue
    changed++
    const x = at % width
    const y = Math.floor(at / width)
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x + 1)
    bottom = Math.max(bottom, y + 1)
  }
  return { changed, box: changed === 0 ? undefined : { left, top, right, bottom }, brightness: brightnessOf(next) }
}

/** A run of frames in which a region kept changing, frame after frame. */
export const Change = Schema.Struct({
  /** The video's time of its first changed frame, in seconds. */
  start: Schema.Finite,
  /** The video's time of its last changed frame. */
  end: Schema.Finite,
  /** Its first and last frames, counted from 0 in the order the file has them. */
  frames: Schema.Tuple([Schema.Int, Schema.Int]),
  /** The most of the region one of its frames changed, from 0 to 1. */
  share: Schema.Finite,
  /** Where it changed, in the picture's pixels. */
  box: Box,
  /** The region's mean gray before and after it, from 0 (black) to 1 (white). */
  brightness: Schema.Struct({ before: Schema.Finite, after: Schema.Finite }),
})
export type Change = typeof Change.Type

/** Where the scaled region sits in the picture: its box there, and the scaled frames' size. */
export interface Scan {
  readonly region: Box
  readonly width: number
  readonly height: number
}

/** A box in the scaled region's pixels, in the picture's. */
export const unscaled = (box: Box, { region, width, height }: Scan): Box => {
  const across = (region.right - region.left) / width
  const down = (region.bottom - region.top) / height
  return rounded({
    left: region.left + box.left * across,
    top: region.top + box.top * down,
    right: region.left + box.right * across,
    bottom: region.top + box.bottom * down,
  })
}

const union = (one: Box, other: Box): Box => ({
  left: Math.min(one.left, other.left),
  top: Math.min(one.top, other.top),
  right: Math.max(one.right, other.right),
  bottom: Math.max(one.bottom, other.bottom),
})

/** Where each frame changed, in the picture's pixels, from how it differs: none where it didn't. */
export const areasOf = (steps: ReadonlyArray<Step>, scan: Scan): ReadonlyArray<Box | undefined> =>
  steps.map((step) => (step.box === undefined ? undefined : unscaled(step.box, scan)))

/**
 * The runs of frames in which the region changed: `steps[i]` is how frame `i` differs from frame
 * `i - 1` (the first frame's is nothing changed), `times[i]` its time.
 */
export const changesOf = (
  steps: ReadonlyArray<Step>,
  times: ReadonlyArray<number>,
  scan: Scan,
): ReadonlyArray<Change> => {
  const total = scan.width * scan.height
  const changes: Array<Change> = []
  let open: { first: number; last: number; share: number; box: Box } | undefined
  const close = () => {
    if (open === undefined) return
    changes.push({
      start: thousandth(times[open.first] ?? 0),
      end: thousandth(times[open.last] ?? 0),
      frames: [open.first, open.last],
      share: Math.round(open.share * 10_000) / 10_000,
      box: unscaled(open.box, scan),
      brightness: {
        before: thousandth(steps[open.first - 1]?.brightness ?? 0),
        after: thousandth(steps[open.last]?.brightness ?? 0),
      },
    })
    open = undefined
  }
  steps.forEach((current, index) => {
    if (index === 0 || current.changed < fewestPixels || current.box === undefined) {
      close()
      return
    }
    const share = current.changed / total
    open =
      open === undefined
        ? { first: index, last: index, share, box: current.box }
        : { first: open.first, last: index, share: Math.max(open.share, share), box: union(open.box, current.box) }
  })
  close()
  return changes
}

/**
 * The frames to read a text on, each with the run of frames it stands for: the first frame, and the
 * frames where the region changed, at most `perSecond` a second, so footage that never stops moving
 * isn't read frame by frame but is read while it moves; and always the picture a change settles on,
 * when it holds still for as long.
 */
export const stillRuns = (
  changes: ReadonlyArray<Change>,
  times: ReadonlyArray<number>,
  perSecond = 10,
): ReadonlyArray<{ readonly first: number; readonly last: number }> => {
  if (times.length === 0) return []
  const timeOf = (frame: number) => times[frame] ?? 0
  const ordered = [...changes].sort((one, other) => one.frames[0] - other.frames[0])
  // Each changed frame starts a new picture; the last of a change, the one it settles on.
  const starts = new Set([0])
  const settled = new Set<number>()
  ordered.forEach(({ frames: [first, last] }, index) => {
    for (let frame = first; frame <= last && frame < times.length; frame++) starts.add(frame)
    const next = ordered[index + 1]?.frames[0]
    if (last < times.length && (next === undefined || timeOf(next) - timeOf(last) >= 1 / perSecond)) settled.add(last)
  })
  const kept: Array<number> = []
  for (const frame of [...starts].sort((one, other) => one - other)) {
    const previous = kept.at(-1)
    if (previous === undefined || settled.has(frame) || timeOf(frame) - timeOf(previous) >= 1 / perSecond) {
      kept.push(frame)
    }
  }
  return kept.map((first, index) => ({ first, last: (kept[index + 1] ?? times.length) - 1 }))
}

// --- Text ---------------------------------------------------------------------------------------

/** A line of text as a reader read it: what it says, where, in the picture's pixels, and how sure. */
export interface Line {
  readonly text: string
  readonly box: Box
  readonly confidence: number
  /** Each place the words looked for are on the line, when it holds them and the reader can say. */
  readonly matched?: ReadonlyArray<Box>
}

/** A text as `corte find` compares it: without its accents, so "queres" finds "querés". */
export const folded = (text: string) => text.normalize("NFD").replaceAll(/\p{M}/gu, "")

/**
 * The pattern of `wanted` in a line read, spacing aside: its characters in order, any spaces or none
 * between them, as a reader joins words at punctuation ("2.4.1—98%") or splits them.
 */
export const patternOf = (wanted: string) =>
  Array.from(folded(wanted).replaceAll(/\s+/g, ""), (character) =>
    character.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`),
  ).join(String.raw`\s*`)

/**
 * Each place the line says `wanted`, case, accents and spacing aside: the boxes of those words, or
 * the line's when the reader can't say where on it they are; none when it doesn't say them.
 */
export const matches = (line: Line, wanted: string): ReadonlyArray<Box> =>
  wanted.trim() !== "" && new RegExp(patternOf(wanted), "iu").test(folded(line.text))
    ? (line.matched ?? [line.box])
    : []

/** Where a text shows, from when to when, and where. */
export const Occurrence = Schema.Struct({
  /** What the reader read on the line it's on. */
  line: Schema.String,
  /** The video's time it shows from, in seconds; an image has no time. */
  start: Schema.optional(Schema.Finite),
  /** The video's time it stops showing at, the time of the frame after its last; its end, at the last frame. */
  end: Schema.optional(Schema.Finite),
  /** Its first and last frames, counted from 0 in the order the file has them. */
  frames: Schema.Tuple([Schema.Int, Schema.Int]),
  /** Where it is, in the picture's pixels. */
  box: Box,
  /** How sure the reader was, from 0 to 1: the least over the frames it was read on. */
  confidence: Schema.Finite,
})
export type Occurrence = typeof Occurrence.Type

/**
 * Whether a text read twice stays where it was: its edges within the 2 pixels a reader's box moves
 * by on the same words, so one that moves more is a new place, its own box.
 */
const inPlace = (one: Box, other: Box) =>
  Math.max(
    Math.abs(one.left - other.left),
    Math.abs(one.top - other.top),
    Math.abs(one.right - other.right),
    Math.abs(one.bottom - other.bottom),
  ) <= 2

/** A run of still frames, its lines as read on its first. */
export interface Read {
  readonly first: number
  readonly last: number
  readonly lines: ReadonlyArray<Line>
}

/**
 * Where `wanted` shows over the runs read, in order: one occurrence for each place it stays at over
 * runs that follow one another, ending where a run doesn't have it there. `times` are the frames'
 * times, none for an image; `end` when its picture ends, the time its last frame shows until.
 */
export const occurrencesOf = (
  reads: ReadonlyArray<Read>,
  wanted: string,
  times: ReadonlyArray<number> | undefined,
  end: number | undefined,
): ReadonlyArray<Occurrence> => {
  const done: Array<Occurrence> = []
  let open: Array<{ line: string; first: number; last: number; box: Box; confidence: number }> = []
  const finish = (entry: (typeof open)[number]) => {
    const after = times?.[entry.last + 1] ?? end
    done.push({
      line: entry.line,
      ...(times === undefined ? {} : { start: thousandth(times[entry.first] ?? 0) }),
      ...(times === undefined || after === undefined ? {} : { end: thousandth(after) }),
      frames: [entry.first, entry.last],
      box: rounded(entry.box),
      confidence: Math.round(entry.confidence * 1000) / 1000,
    })
  }
  for (const read of reads) {
    const found = read.lines.flatMap((line) =>
      matches(line, wanted).map((box) => ({ line: line.text, box, confidence: line.confidence })),
    )
    const next: typeof open = []
    for (const hit of found) {
      const going = open.find((entry) => entry.last === read.first - 1 && inPlace(entry.box, hit.box))
      if (going === undefined) {
        next.push({ line: hit.line, first: read.first, last: read.last, box: hit.box, confidence: hit.confidence })
      } else {
        open = open.filter((entry) => entry !== going)
        next.push({ ...going, last: read.last, confidence: Math.min(going.confidence, hit.confidence) })
      }
    }
    open.forEach(finish)
    open = next
  }
  open.forEach(finish)
  return done.sort((one, other) => one.frames[0] - other.frames[0] || one.box.top - other.box.top)
}

// --- Through a film -----------------------------------------------------------------------------

/** Where a film draws a picture: as `Svg.Laid` says it, for an image or a video. */
export interface Placement {
  /** The box it fills in its own coordinates, and how it fills it. */
  readonly box: Box
  readonly fit: "contain" | "cover" | "fill"
  /** From its coordinates to the frame's pixels, as SVG writes a map. */
  readonly transform: {
    readonly a: number
    readonly b: number
    readonly c: number
    readonly d: number
    readonly e: number
    readonly f: number
  }
  /** What of it shows, in the frame's pixels: inside the clips around it. */
  readonly shows: Box | undefined
}

/**
 * A box of a picture `width` by `height` pixels where a frame draws it: the picture fitted in its
 * box, carried to the frame, its bounds there cut to what shows. Nothing when none of it shows.
 */
export const onFrame = (
  box: Box,
  { width, height }: { readonly width: number; readonly height: number },
  placement: Placement,
): Box | undefined => {
  const { box: into, fit, transform, shows } = placement
  const across = into.right - into.left
  const down = into.bottom - into.top
  const contain = Math.min(across / width, down / height)
  const cover = Math.max(across / width, down / height)
  const [scaleX, scaleY] =
    fit === "fill" ? [across / width, down / height] : fit === "cover" ? [cover, cover] : [contain, contain]
  const left = into.left + (across - width * scaleX) / 2
  const top = into.top + (down - height * scaleY) / 2
  // Cut first where it's drawn, before the groups around it move or turn it: `cover` crops the
  // video to the box it fills.
  const local = {
    left: Math.max(left + box.left * scaleX, into.left),
    top: Math.max(top + box.top * scaleY, into.top),
    right: Math.min(left + box.right * scaleX, into.right),
    bottom: Math.min(top + box.bottom * scaleY, into.bottom),
  }
  if (local.right <= local.left || local.bottom <= local.top || shows === undefined) return undefined
  const { a, b, c, d, e, f } = transform
  const corners = [
    [local.left, local.top],
    [local.right, local.top],
    [local.left, local.bottom],
    [local.right, local.bottom],
  ].map(([x = 0, y = 0]) => [a * x + c * y + e, b * x + d * y + f] as const)
  const xs = corners.map(([x]) => x)
  const ys = corners.map(([, y]) => y)
  // Then by what shows on the frame: the clips around it.
  const cut = {
    left: Math.max(Math.min(...xs), shows.left),
    top: Math.max(Math.min(...ys), shows.top),
    right: Math.min(Math.max(...xs), shows.right),
    bottom: Math.min(Math.max(...ys), shows.bottom),
  }
  return cut.right > cut.left && cut.bottom > cut.top ? rounded(cut) : undefined
}

/** What of `box` a frame of `size` holds: none when it lies past the frame's edges. */
export const within = (box: Box, { width, height }: { readonly width: number; readonly height: number }) => {
  const cut = {
    left: Math.max(box.left, 0),
    top: Math.max(box.top, 0),
    right: Math.min(box.right, width),
    bottom: Math.min(box.bottom, height),
  }
  return cut.right > cut.left && cut.bottom > cut.top ? cut : undefined
}

/**
 * The frame of the video a film at `fps` shows at the video's time `time`, as its decoder picks
 * it: the time falls to the film's frame at or before it, and FFmpeg's `fps` filter gives that
 * frame the last of the video's whose own time, rounded to the nearest of the film's frames, isn't
 * past it. So a frame of the video may show a little before its time, never a whole frame. `times`
 * in order. A time halfway between two film frames goes to the later, as FFmpeg rounds it, though
 * the times, in floating point, fall a hair short of the half.
 */
export const shownAt = (times: ReadonlyArray<number>, time: number, fps: number): number => {
  const slot = Math.floor(time * fps + 1e-6)
  const slotOf = (index: number) => Math.floor((times[index] ?? 0) * fps + 0.5 + 1e-6)
  let low = 0
  let high = times.length - 1
  if (high < 0 || slotOf(0) > slot) return 0
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (slotOf(middle) <= slot) low = middle
    else high = middle - 1
  }
  return low
}

/** A film frame that shows the footage: where it draws it, and the video's frame it shows. */
export interface Shown {
  readonly frame: number
  /** The video's frame it shows, counted from 0 in the file's order. */
  readonly source: number
  /** The video's time the film draws, in seconds: what picks `source`. */
  readonly time: number
  /** Where it draws it on the frame; nothing when a texture draws it, which a source then places. */
  readonly placement: Placement | undefined
  /** The texture it's drawn into, when it is: a pixels source then draws it as it likes. */
  readonly texture?: string | undefined
}

/** Where a text shows in a film: its frames, and where on them. */
export const FilmOccurrence = Schema.Struct({
  /** What the reader read on the line it's on. */
  line: Schema.String,
  /** The film's frames it shows on, first and last. */
  frames: Schema.Tuple([Schema.Int, Schema.Int]),
  /** Where it is on the frame, in its pixels; none when a texture draws it. */
  box: Schema.optional(Box),
  /** The texture that draws it, when one does: where it lands is the source's to say. */
  texture: Schema.optional(Schema.String),
  /** Where and when it is in the video. */
  video: Occurrence,
})
export type FilmOccurrence = typeof FilmOccurrence.Type

/**
 * Where a change in the video shows in a film: the film frame it first shows on, and where. A change
 * is the video's, a run of its changed frames as `corte find` gives it on the file, said once: a run
 * the film plays slowly over several frames, a flash that comes and goes, is said where it starts.
 */
export const FilmChange = Schema.Struct({
  /** The film's frame it first shows on. */
  frame: Schema.Int,
  /** Where it is on that frame, in its pixels; none when a texture draws it. */
  box: Schema.optional(Box),
  texture: Schema.optional(Schema.String),
  /** The change, in the video's time and pixels. */
  video: Change,
})
export type FilmChange = typeof FilmChange.Type

// The same place on the frame, as a text read twice is: a film that moves or scales the footage
// moves the words, and each place is an occurrence of its own, its box where they are.
const sameBox = (one: Box | undefined, other: Box | undefined) =>
  one === undefined || other === undefined ? one === other : inPlace(one, other)

/**
 * Where the video's occurrences show in the film: each one's runs of film frames that show a frame
 * of it, split where it moves on the frame. `size` is the video's.
 */
export const filmOccurrences = (
  occurrences: ReadonlyArray<Occurrence>,
  shown: ReadonlyArray<Shown>,
  size: { readonly width: number; readonly height: number },
): ReadonlyArray<FilmOccurrence> =>
  occurrences.flatMap((occurrence) => {
    const runs: Array<{ first: number; last: number; box: Box | undefined; texture: string | undefined }> = []
    for (const at of shown) {
      if (at.source < occurrence.frames[0] || at.source > occurrence.frames[1]) continue
      const box = at.placement === undefined ? undefined : onFrame(occurrence.box, size, at.placement)
      // Cropped or clipped away on this frame: it doesn't show.
      if (at.placement !== undefined && box === undefined) continue
      // The run it goes on from: the same place on the frame before, though the video is drawn
      // elsewhere too, on the same frames.
      const last = runs.find((run) => run.last === at.frame - 1 && run.texture === at.texture && sameBox(run.box, box))
      if (last !== undefined) {
        last.last = at.frame
      } else {
        runs.push({ first: at.frame, last: at.frame, box, texture: at.texture })
      }
    }
    return runs.map(({ first, last, box, texture }) => ({
      line: occurrence.line,
      frames: [first, last] as const,
      ...(box === undefined ? {} : { box }),
      ...(texture === undefined ? {} : { texture }),
      video: occurrence,
    }))
  })

/** Whether `outer` holds all of `inner`. */
const holds = (outer: Box, inner: Box) =>
  outer.left <= inner.left && outer.top <= inner.top && outer.right >= inner.right && outer.bottom >= inner.bottom

/** The drawings of the video by the film frame they're on. */
export const byFrame = (shown: ReadonlyArray<Shown>): ReadonlyMap<number, ReadonlyArray<Shown>> => {
  const frames = new Map<number, Array<Shown>>()
  for (const drawn of shown) frames.set(drawn.frame, [...(frames.get(drawn.frame) ?? []), drawn])
  return frames
}

/**
 * The same playing of the video on the film's frame before `at`'s: the drawing there, in the same
 * texture or none, at the nearest time not past `at`'s; another playing is further back, or ahead.
 * None when that frame doesn't draw it.
 */
export const previousOf = (at: Shown, byFrame: ReadonlyMap<number, ReadonlyArray<Shown>>): Shown | undefined =>
  (byFrame.get(at.frame - 1) ?? [])
    .filter((drawn) => drawn.texture === at.texture && drawn.time <= at.time + 1e-9)
    .reduce<Shown | undefined>(
      (best, drawn) => (best === undefined || drawn.time > best.time ? drawn : best),
      undefined,
    )

/**
 * When the playing of the video drawn at `at` last showed a frame from before `first`: followed back
 * a film frame at a time, as the film drew it, at whatever rate it plays; none when the film doesn't
 * draw it that far back, as when it first shows the video already past `first`.
 */
export const before = (
  first: number,
  at: Shown,
  byFrame: ReadonlyMap<number, ReadonlyArray<Shown>>,
): number | undefined => {
  for (let previous = previousOf(at, byFrame); previous !== undefined; previous = previousOf(previous, byFrame)) {
    if (previous.source < first) return previous.time
  }
  return undefined
}

/**
 * The film frames that may show each of the video's changes, in order, by the model: for each
 * playing of the video that showed it before the change, the frames it shows the change on, from the
 * first, which may be past it, where the film skips the frames it's on, to the change's last frame or
 * that first one, if later; with where on the frame. A playing the film first shows already past the
 * change shows none. `areas` are where each of the video's frames changed. Whether it shows, a flash
 * between two frames the film shows or something the film draws over, the frames as drawn say: see
 * `Seen.seenChanges`.
 */
export const changeCandidates = (
  changes: ReadonlyArray<Change>,
  shown: ReadonlyArray<Shown>,
  size: { readonly width: number; readonly height: number },
  areas: ReadonlyArray<Box | undefined>,
): ReadonlyArray<ReadonlyArray<ChangeCandidate>> => {
  const frames = byFrame(shown)
  const inOrder = [...shown].sort((one, other) => one.frame - other.frame)
  // Each drawing's playing: the one on the frame before, followed, or a new one.
  const playing = new Map<Shown, number>()
  for (const at of inOrder) {
    const previous = previousOf(at, frames)
    playing.set(at, (previous === undefined ? undefined : playing.get(previous)) ?? playing.size)
  }
  return changes.map((change) => {
    const [first, last] = change.frames
    // What changed by each of its frames: a change that moves shows where its part so far is seen.
    const sofar: Array<Box> = []
    for (let frame = first; frame <= last; frame++) {
      const area = areas[frame]
      const earlier = sofar.at(-1)
      sofar.push(area === undefined ? (earlier ?? change.box) : earlier === undefined ? area : union(earlier, area))
    }
    // How far each playing's frames may show it from: the change's last frame, or the first it shows.
    const reach = new Map<number, number>()
    for (const at of inOrder) {
      const which = playing.get(at) ?? 0
      if (at.source >= first && !reach.has(which)) reach.set(which, Math.max(last, at.source))
    }
    return inOrder.flatMap((at) => {
      if (at.source < first || at.source > (reach.get(playing.get(at) ?? 0) ?? last)) return []
      if (before(first, at, frames) === undefined) return []
      // A later change over all its place, before the frame this shows, is what the film shows there:
      // the film skips from before both to after, and this one, a flash or one undone, it never shows
      // apart. One over part of it leaves it its own, and the frames as drawn say what of each shows.
      const superseded = changes.some(
        (other) => other.frames[0] > first && other.frames[0] <= at.source && holds(other.box, change.box),
      )
      if (superseded) return []
      const changed = sofar[Math.min(at.source, last) - first] ?? change.box
      const box = at.placement === undefined ? undefined : onFrame(changed, size, at.placement)
      if (at.placement !== undefined && box === undefined) return []
      const found: FilmChange = {
        frame: at.frame,
        ...(box === undefined ? {} : { box }),
        ...(at.texture === undefined ? {} : { texture: at.texture }),
        video: change,
      }
      return [{ found, at }]
    })
  })
}

/** A film frame that may show a change, by the model: where, and the drawing of the video it's on. */
export interface ChangeCandidate {
  readonly found: FilmChange
  readonly at: Shown
}

/** Where the video's changes first show in the film, by the model alone: each one's first candidate. */
export const filmChanges = (
  changes: ReadonlyArray<Change>,
  shown: ReadonlyArray<Shown>,
  size: { readonly width: number; readonly height: number },
  areas: ReadonlyArray<Box | undefined>,
): ReadonlyArray<FilmChange> =>
  changeCandidates(changes, shown, size, areas).flatMap((candidates) =>
    candidates.slice(0, 1).map(({ found }) => found),
  )

// --- What the file is ---------------------------------------------------------------------------

/** How a video's frames come: the rate its header gives, the rate they came at, and whether it held. */
export const Rate = Schema.Struct({
  /** Frames a second, as the file's header gives it. */
  header: Schema.optional(Schema.Finite),
  /** Frames a second they came at: its frames over the time from its first to its last. */
  frames: Schema.Finite,
  /** Whether they came evenly: no gap between two frames off the usual one by a quarter. */
  steady: Schema.Boolean,
})
export type Rate = typeof Rate.Type

/** How the frames at `times` came, against the rate a header gives. */
export const rateOf = (times: ReadonlyArray<number>, header: number | undefined): Rate | undefined => {
  if (times.length < 2) return undefined
  const span = (times.at(-1) ?? 0) - (times[0] ?? 0)
  if (span <= 0) return undefined
  const gaps = times.slice(1).map((time, index) => time - (times[index] ?? 0))
  const usual = [...gaps].sort((one, other) => one - other)[Math.floor(gaps.length / 2)] ?? 0
  return {
    ...(header === undefined ? {} : { header }),
    frames: Math.round(((times.length - 1) / span) * 1000) / 1000,
    steady: gaps.every((gap) => Math.abs(gap - usual) <= usual / 4),
  }
}

/** What a reader of the answer should know about the rate: a header that says one and frames another. */
export const rateWarnings = (rate: Rate | undefined): ReadonlyArray<string> => {
  if (rate === undefined) return []
  const warnings: Array<string> = []
  if (rate.header !== undefined && Math.abs(rate.header - rate.frames) / rate.frames > 0.02) {
    warnings.push(
      `Its header says ${rate.header} fps, but its frames came at ${rate.frames} fps: use the times given here, not a frame number over a rate`,
    )
  }
  if (!rate.steady) {
    warnings.push(
      "Its frames didn't come evenly, as a screen recording's under load: a frame's time is its own, not its number over a rate",
    )
  }
  return warnings
}

const seconds = (time: number | undefined) => (time === undefined ? "" : `${time.toFixed(3)} s`)
const boxText = ({ left, top, right, bottom }: Box) => `[${left}, ${top}, ${right}, ${bottom}]`

/** A change, said: when, how much, where, and whether the region darkened or lightened. */
export const describeChange = (change: Change, where = boxText(change.box)) => {
  const { before, after } = change.brightness
  const shift = after - before > 0.05 ? ", lighter after" : before - after > 0.05 ? ", darker after" : ""
  const when =
    change.frames[0] === change.frames[1]
      ? `at ${seconds(change.start)} (frame ${change.frames[0]})`
      : `from ${seconds(change.start)} to ${seconds(change.end)} (frames ${change.frames[0]}–${change.frames[1]})`
  return `changes ${when}: ${(change.share * 100).toFixed(2)}% of the region, in ${where}${shift}`
}

/** An occurrence, said. */
export const describeOccurrence = (occurrence: Occurrence) =>
  `"${occurrence.line}" ${
    occurrence.start === undefined
      ? ""
      : `from ${seconds(occurrence.start)}${occurrence.end === undefined ? "" : ` to ${seconds(occurrence.end)}`} `
  }(frames ${occurrence.frames[0]}–${occurrence.frames[1]}) at ${boxText(occurrence.box)}, ${Math.round(occurrence.confidence * 100)}% sure`

/** An occurrence in a film, said. */
export const describeFilmOccurrence = (occurrence: FilmOccurrence) =>
  `"${occurrence.line}" on film frames ${occurrence.frames[0]}–${occurrence.frames[1]}${
    occurrence.box === undefined ? ` inside the texture ${occurrence.texture ?? ""}` : ` at ${boxText(occurrence.box)}`
  }: the video's ${seconds(occurrence.video.start)}, at ${boxText(occurrence.video.box)} in it`

/** A change in a film, said. */
export const describeFilmChange = (change: FilmChange) =>
  `film frame ${change.frame}${
    change.box === undefined ? ` inside the texture ${change.texture ?? ""}` : ` at ${boxText(change.box)}`
  }: the video ${describeChange(change.video)}`
