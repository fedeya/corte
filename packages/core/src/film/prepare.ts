import * as Span from "@corte/runtime/Span"
import * as Duration from "effect/Duration"
import * as Effect from "effect/Effect"
import * as Option from "effect/Option"
import type * as Captions from "../captions.ts"
import type { Format, Prepared, Spec } from "./value.ts"
import * as Heard from "../audio/heard.ts"
import * as Cut from "../cut.ts"
import type { SceneTreeError } from "../effect-ui/errors.ts"
import * as Internal from "./definition.ts"
import * as Measure from "@corte/runtime/Measure"
import * as Nests from "./nest-placements.ts"
import { drawWithProps } from "./draw.ts"
import { captionsOf, unheard } from "../audio/placements.ts"
import * as Files from "../assets/files.ts"
import { layoutAt } from "./cut.ts"
import { framesBefore } from "../time/frames.ts"
import { type Layout, InvalidValueError } from "./timing.ts"
import * as Assets from "../assets/assets.ts"
import * as Scene from "../scene.ts"
import * as Sound from "../sound.ts"
import { fail } from "./errors.ts"
import { pictureOf, type Picture } from "./picture.ts"
import { drawNests } from "./draw-nests.ts"
import { stillOf } from "./still.ts"
import { warningsOf } from "./warnings.ts"
import { loadTimeline } from "./resources.ts"

// The layout with the sound of the footage it plays: decoded once laid out, as film time can't wait on
// FFmpeg, and only for the videos a clip plays heard, so a recording drawn silent is never decoded.
const withFootage = Effect.fnUntraced(function* (layout: Layout, footage: ReadonlyMap<string, Assets.DecodedVideo>) {
  // What the film hears, and what each nest does alone.
  const heard = new Set(
    [layout.timing, ...[...layout.nests.values()].map(({ timing }) => timing)].flatMap(({ sounds }) =>
      sounds.filter((placed) => !unheard(placed)).map(({ sound }) => sound),
    ),
  )
  const sounds = new Map(layout.sounds)
  for (const [name, decoded] of footage) {
    if (!heard.has(name) || decoded.sound === undefined) continue
    const { sampleRate, channels } = yield* decoded.sound
    sounds.set(name, Sound.fromSamples(name, { sampleRate, channels }))
  }
  const withSound: Layout = { ...layout, sounds }
  return withSound
})

export const prepare = Effect.fnUntraced(function* <E, R>(
  options: {
    readonly defaultFont?: Assets.FontFile | undefined
    readonly fallbackFonts?: ReadonlyArray<Assets.FontFile> | undefined
    readonly captions?: Captions.Options | undefined
  },
  format: Format,
  timeline: Effect.Effect<void, E, R>,
) {
  const { fps } = format
  // Reject settings that would silently leave the picture without subtitles before making any takes.
  for (const field of Object.keys(options.captions ?? {})) {
    if (field !== "linger" && field !== "view") {
      return yield* fail(
        new InvalidValueError({
          what: "caption",
          detail: `Unknown caption setting "${field}". Use view to draw captions and linger to keep them on after speech`,
        }),
      )
    }
  }
  const { linger = "250 millis" } = options.captions ?? {}
  const lingerFrames =
    Span.frames(linger) ??
    Option.match(Span.parse(linger), {
      onNone: () => undefined,
      onSome: (span) => (Duration.isNegative(span) ? undefined : Math.round(Duration.toSeconds(span) * fps)),
    })
  if (lingerFrames === undefined || !Number.isSafeInteger(lingerFrames) || lingerFrames < 0) {
    return yield* fail(
      new InvalidValueError({
        what: "caption",
        detail: `Captions linger for ${String(linger)}. Give linger a finite, non-negative duration such as "0.2 seconds"`,
      }),
    )
  }
  const fallbacks = options.fallbackFonts ?? []
  const settings = {
    fonts: options.defaultFont === undefined ? fallbacks : [options.defaultFont, ...fallbacks],
    [Files.FilmDefaults]: options.defaultFont === undefined,
  }
  const assets = yield* Assets.load(settings, format)
  const { recorded, sizes, bind, withFonts } = yield* loadTimeline(assets, fps, timeline)
  const { layout: timed, footage, nests } = recorded
  const laidOut = layoutAt(yield* withFootage(timed, footage).pipe(Effect.withSpan(Measure.preparing.footage)), fps)
  const captionView = options.captions?.view
  const drawCue = captionView === undefined ? undefined : drawWithProps(captionView)
  // Every nest's cut, by name, for `Cut.nested`: in the film's cut and in each nest's; and what the
  // film and each nest heard of what they listened to.
  const shared = yield* Heard.Shared
  if (shared !== undefined) Heard.restore(laidOut, fps, shared)
  const laidCut = yield* Effect.sync(() => Cut.fromLayout(laidOut, fps)).pipe(
    Effect.withSpan(Measure.preparing.listening),
  )
  const nestCuts = laidCut.nests

  const film = yield* pictureOf(
    {
      timing: laidOut.timing,
      viewport: { width: format.width, height: format.height },
      durationInFrames: framesBefore(laidOut.timing.end, fps),
      cut: laidCut,
      fps,
      withFonts,
    },
    recorded,
  )

  // Each nest's picture, at its own size, from its own zero.
  const nestPictures = new Map<string, Picture>()
  for (const [name, { timing, size }] of laidOut.nests) {
    const laid = nests.get(name)
    const nested = nestCuts[name]
    if (laid === undefined || nested === undefined) return yield* Effect.die(`No cut for the nest "${name}"`)
    const picture = yield* pictureOf(
      {
        timing,
        viewport: size,
        durationInFrames: Math.max(1, framesBefore(timing.end, fps)),
        cut: { ...nested, nests: nestCuts },
        fps,
        withFonts,
      },
      laid,
    )
    nestPictures.set(name, picture)
  }
  const withNests = drawNests(nestPictures, fps, assets, sizes)

  // One prepared value per cut. The root can inspect every definition, including unused ones.
  // Each other cut sees exactly the descendants its placements reach, in first-play order.
  const nestFilms = new Map<string, Prepared<SceneTreeError>>()
  const prepareCut = (picture: Picture, nest?: Scene.AssetId): Prepared<SceneTreeError> => {
    const { timing, viewport, durationInFrames } = picture
    const played = Nests.placements(timing, laidOut.nests)
    const layout =
      nest === undefined
        ? laidOut
        : {
            ...laidOut,
            timing,
            nests: new Map(
              Array.from(played.names).flatMap((name) => {
                const found = laidOut.nests.get(name)
                return found === undefined ? [] : [[name, found] as const]
              }),
            ),
          }
    const video: Spec = Object.freeze({ ...viewport, fps, durationInFrames })
    const cues = captionsOf(layout, fps, durationInFrames, lingerFrames)
    // A line has local cues at every level. Burn it in once, after placement on the root.
    const captions =
      nest === undefined && drawCue !== undefined
        ? cues.map((cue) => ({ first: cue.startFrame, last: cue.endFrame, draw: drawCue(cue) }))
        : []
    const still = stillOf(picture, layout, fps)
    return {
      video,
      assets,
      sceneAt: (frame) =>
        bind(
          Effect.flatMap(picture.withOverlays(frame, captions), (drawn) =>
            withNests(drawn, nest === undefined ? [] : [{ nest, frame }]),
          ),
        ),
      shots: timing.shots,
      layout,
      captions: cues,
      warnings: warningsOf(layout, played, fps),
      [Internal.StillId]: (...args) => bind(Effect.flatMap(still(...args), withNests)),
      [Internal.NestsId]: nestFilms,
    }
  }
  for (const [name, picture] of nestPictures) {
    nestFilms.set(name, prepareCut(picture, Scene.AssetId.make(name)))
  }
  return prepareCut(film)
})
