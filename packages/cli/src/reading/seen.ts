import * as Effect from "effect/Effect"
import * as Scene from "@corte/core/Scene"
import * as Find from "./find.ts"
import type * as Media from "./media.ts"

// What a film shows of its footage, as it draws it: `Find`'s model of where the film places the
// video (its fit, crop, transforms, clips and the frames its decoder picks) says where to look and
// when, and the frames drawn say whether it shows there. What the film draws over the footage hides
// it; what the model can't foresee, the pixels settle.

/**
 * The film's frames as it draws them, `width` × `height`: `rgba` draws `box` of a frame, in whole
 * pixels, RGBA over black, `box`'s size; with `back`, the footage drawn there at `back.time` drawn
 * at `back.then`.
 */
export interface Drawn<E> {
  readonly width: number
  readonly height: number
  readonly rgba: (
    frame: number,
    box: Find.Box,
    back?: { readonly time: number; readonly then: number },
  ) => Effect.Effect<Uint8Array, E>
}

/** A box of a drawn frame: gray to compare, and blue, green, red bytes to read. */
export interface Crop {
  readonly box: Find.Box
  readonly picture: Media.Picture
  readonly gray: Uint8Array
}

/** `box` in whole pixels of a frame `width` × `height`: none when it lies past its edges. */
export const pixelBox = (box: Find.Box, width: number, height: number): Find.Box | undefined => {
  const left = Math.max(0, Math.floor(box.left))
  const top = Math.max(0, Math.floor(box.top))
  const right = Math.min(width, Math.ceil(box.right))
  const bottom = Math.min(height, Math.ceil(box.bottom))
  return right > left && bottom > top ? { left, top, right, bottom } : undefined
}

/** A frame's `box`, drawn: its RGBA, over black, as gray and as blue, green, red. */
export const cropOf = (rgba: Uint8Array, box: Find.Box): Crop => {
  const across = box.right - box.left
  const down = box.bottom - box.top
  const gray = new Uint8Array(across * down)
  const bgr = new Uint8Array(across * down * 3)
  for (let at = 0; at < across * down; at++) {
    const alpha = (rgba[at * 4 + 3] ?? 0) / 255
    const red = (rgba[at * 4] ?? 0) * alpha
    const green = (rgba[at * 4 + 1] ?? 0) * alpha
    const blue = (rgba[at * 4 + 2] ?? 0) * alpha
    gray[at] = Math.round(0.299 * red + 0.587 * green + 0.114 * blue)
    bgr[at * 3] = Math.round(blue)
    bgr[at * 3 + 1] = Math.round(green)
    bgr[at * 3 + 2] = Math.round(red)
  }
  return { box, picture: { width: across, height: down, bgr }, gray }
}

/** How two crops of the same box differ: the box of what changed, on the frame, when enough did. */
export const changedIn = (before: Crop, after: Crop): Find.Box | undefined => {
  const step = Find.step(before.gray, after.gray, before.picture.width)
  if (step.changed < Find.fewestPixels || step.box === undefined) return undefined
  return {
    left: before.box.left + step.box.left,
    top: before.box.top + step.box.top,
    right: before.box.left + step.box.right,
    bottom: before.box.top + step.box.bottom,
  }
}

/**
 * The frame's scene with the video `asset`, where it's drawn at `time`, drawn at `then` instead, and
 * all else as it is: what the frame would show were that playing of the video where it was then.
 * Another playing of the same video, at another time, stays as it is.
 */
export const footageAt = (node: Scene.Node, asset: string, time: number, then: number): Scene.Node => {
  switch (node._tag) {
    case "Video":
      return node.asset === asset && Math.abs(node.time - time) < 1e-9 ? { ...node, time: then } : node
    case "Group":
      return {
        ...node,
        children: node.children.map((child) => footageAt(child, asset, time, then)),
        ...(node.mask === undefined ? {} : { mask: node.mask.map((child) => footageAt(child, asset, time, then)) }),
      }
    default:
      return node
  }
}

/** A frame's `box` alone, to draw: the frame's scene moved so the box's corner is its own. */
export const cropScene = (frame: Scene.Frame, box: Find.Box, root: Scene.Group = frame.root): Scene.Frame =>
  Scene.Frame({
    width: box.right - box.left,
    height: box.bottom - box.top,
    root: Scene.Group({ translate: { x: -box.left, y: -box.top }, children: [root] }),
  })

/**
 * When the playing of the video drawn at `at` last showed a frame from before `first`: followed back
 * a film frame at a time, as the film drew it, at whatever rate it plays, to the last frame it shows
 * one from before; none when the film doesn't draw it that far back. A playing a frame earlier is
 * the one drawn then at the nearest time not past its own: another playing is further back, or ahead.
 */
export const before = (
  first: number,
  at: Find.Shown,
  byFrame: ReadonlyMap<number, ReadonlyArray<Find.Shown>>,
): number | undefined => {
  let current = at
  for (let frame = at.frame - 1; ; frame--) {
    const previous = (byFrame.get(frame) ?? [])
      .filter((drawn) => drawn.texture === at.texture && drawn.time <= current.time + 1e-9)
      .reduce<Find.Shown | undefined>(
        (best, drawn) => (best === undefined || drawn.time > best.time ? drawn : best),
        undefined,
      )
    if (previous === undefined) return undefined
    if (previous.source < first) return previous.time
    current = previous
  }
}

/** The drawings of the video by the film frame they're on. */
export const byFrame = (shown: ReadonlyArray<Find.Shown>): ReadonlyMap<number, ReadonlyArray<Find.Shown>> => {
  const frames = new Map<number, Array<Find.Shown>>()
  for (const drawn of shown) frames.set(drawn.frame, [...(frames.get(drawn.frame) ?? []), drawn])
  return frames
}

/** A text's box with room round it, for a reader that finds lines by what's round them. */
export const roomAround = (box: Find.Box): Find.Box => {
  const room = Math.max(6, (box.bottom - box.top) / 2)
  return { left: box.left - room, top: box.top - room, right: box.right + room, bottom: box.bottom + room }
}

/** Whether `found` covers most of `box`'s place: the words read where the model said they'd be. */
export const readAt = (found: Find.Box, box: Find.Box) => {
  const across = Math.min(found.right, box.right) - Math.max(found.left, box.left)
  const down = Math.min(found.bottom, box.bottom) - Math.max(found.top, box.top)
  const area = (found.right - found.left) * (found.bottom - found.top)
  return across > 0 && down > 0 && area > 0 && (across * down) / area >= 0.5
}

/**
 * Where the video's changes show in the film as drawn: of the frames `Find.changeCandidates` says
 * may show each, in order, the first whose box differs from itself drawn with that playing of the
 * video taken back to before the change, with the box of what differs. All else drawn the same, only
 * the video's change can differ there: one the film draws something over isn't seen, though what's
 * over it changes too. A change on a texture, or one its playing never showed before, is taken as the
 * model says.
 */
export const seenChanges = Effect.fnUntraced(function* <E>(
  candidates: ReadonlyArray<ReadonlyArray<Find.ChangeCandidate>>,
  shown: ReadonlyArray<Find.Shown>,
  drawn: Drawn<E>,
) {
  const frames = byFrame(shown)
  const seen: Array<Find.FilmChange> = []
  let count = 0
  const crop = (frame: number, box: Find.Box, back?: { readonly time: number; readonly then: number }) =>
    Effect.map(drawn.rgba(frame, box, back), (rgba) => {
      count += 1
      return cropOf(rgba, box)
    })
  for (const each of candidates) {
    for (const { found, at } of each) {
      const box = found.box === undefined ? undefined : pixelBox(found.box, drawn.width, drawn.height)
      const then = before(found.video.frames[0], at, frames)
      if (box === undefined || then === undefined) {
        seen.push(found)
        break
      }
      const earlier = yield* crop(found.frame, box, { time: at.time, then })
      const now = yield* crop(found.frame, box)
      const changed = changedIn(earlier, now)
      if (changed !== undefined) {
        seen.push({ ...found, box: changed })
        break
      }
    }
  }
  return { changes: seen, drawn: count }
})

/** How many crops read are kept to compare with: a picture seen again isn't read again. */
const keptReads = 8

/**
 * Where a text shows in the film as drawn: each run `Find.filmOccurrences` gives, its box and the
 * room round it drawn on every frame of it, and read where it differs from what was read before. A
 * run is kept where the words are read at their box, split on the frames they aren't: the film drew
 * something over them. One on a texture is taken as the model says.
 */
export const seenOccurrences = Effect.fnUntraced(function* <E, F>(
  occurrences: ReadonlyArray<Find.FilmOccurrence>,
  wanted: string,
  drawn: Drawn<E>,
  read: (
    picture: Media.Picture,
    offset: { readonly left: number; readonly top: number },
  ) => Effect.Effect<ReadonlyArray<Find.Line>, F>,
) {
  const seen: Array<Find.FilmOccurrence> = []
  let count = 0
  let reads = 0
  for (const occurrence of occurrences) {
    const box = occurrence.box
    const around = box === undefined ? undefined : pixelBox(roomAround(box), drawn.width, drawn.height)
    if (box === undefined || around === undefined) {
      seen.push(occurrence)
      continue
    }
    // The last crops read, and what they said: one alike is the same picture, said the same.
    const known: Array<{ readonly gray: Crop; readonly shows: boolean }> = []
    let start: number | undefined
    const [firstFrame, lastFrame] = occurrence.frames
    for (let frame = firstFrame; frame <= lastFrame + 1; frame++) {
      let shows = false
      if (frame <= lastFrame) {
        const crop = cropOf(yield* drawn.rgba(frame, around), around)
        count += 1
        const alike = known.find((entry) => changedIn(entry.gray, crop) === undefined)
        if (alike === undefined) {
          reads += 1
          const lines = yield* read(crop.picture, { left: around.left, top: around.top })
          shows = lines.some((line) => Find.matches(line, wanted).some((found) => readAt(found, box)))
          known.unshift({ gray: { ...crop, picture: { ...crop.picture, bgr: new Uint8Array(0) } }, shows })
          known.length = Math.min(known.length, keptReads)
        } else {
          shows = alike.shows
        }
      }
      if (shows && start === undefined) start = frame
      if (!shows && start !== undefined) {
        seen.push({ ...occurrence, frames: [start, frame - 1] })
        start = undefined
      }
    }
  }
  return { occurrences: seen, drawn: count, reads }
})
