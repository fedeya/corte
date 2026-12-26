import { Videos } from "../assets/presentation.ts"
import type * as Moment from "../moment.ts"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import { SceneTreeError } from "../effect-ui/errors.ts"
import { PictureSizes } from "../effect-ui/rooms.ts"
import * as Measure from "@corte/runtime/Measure"
import * as Metrics from "../text/metrics.ts"
import * as Files from "../assets/files.ts"
import { InvalidValueError } from "./timing.ts"
import * as Sources from "../pixels/sources.ts"
import type * as Pixels from "../pixels.ts"
import * as Assets from "../assets/assets.ts"
import * as Laying from "../layout/layout.ts"
import type * as Scene from "../scene.ts"
import { DuplicateNameError, fail } from "./errors.ts"
import { run } from "./layout.ts"

// A replay can discover a file per pass. Bound both a stalled sequence and
// the total work of a timeline that keeps making progress without finishing.
const maxStalledPasses = 8
const maxFilePasses = 100_000

// Replaying a timeline can discover more files. Keep requests local to this
// preparation, then use the same loaded assets when drawing the film and its nests.
export const loadTimeline = Effect.fnUntraced(function* <E, R>(
  assets: Assets.Loaded,
  fps: Moment.FrameRate,
  timeline: Effect.Effect<void, E, R>,
) {
  const defaults = assets.fonts
  const context = yield* Effect.context<Pixels.Platform | Scope.Scope>()
  const prepareAsset = assets[Sources.UseId]
  const requested = new Map<string, Files.Picture | Assets.SoundFile>()
  // Sequential reads can take one pass per file. Count a stall only when
  // the timeline keeps asking for new names without using more of what it read.
  const used = new Set<object>()
  let progress = 0
  let stalled = 0
  let passes = 0
  const read = Effect.fnUntraced(function* (provisional: boolean) {
    if (provisional || requested.size === 0) {
      requested.clear()
      progress = 0
      stalled = 0
      used.clear()
      return false
    }
    stalled = used.size > progress ? 0 : stalled + 1
    progress = Math.max(progress, used.size)
    used.clear()
    passes++
    for (const file of requested.values()) {
      if (stalled >= maxStalledPasses || passes > maxFilePasses) {
        return yield* fail(
          new InvalidValueError({
            what: Assets.isSoundFile(file) ? "sound" : Assets.isVideoFile(file) ? "footage" : "shot",
            detail: `The timeline keeps requesting new files on replay, now "${file.name}". Choose file names from stable inputs, independent of which files have loaded`,
          }),
        )
      }
      yield* prepareAsset(file).pipe(
        Effect.catchTag("UndeclaredAssetError", (reason) => Effect.fail(new SceneTreeError({ reason }))),
      )
    }
    requested.clear()
    return true
  })
  const recorded = yield* run(
    timeline.pipe(
      Effect.provideService(Assets.Assets, assets),
      Effect.provideService(Sources.Preparation, { context }),
      Effect.provideService(Files.Requested, {
        image: assets.images,
        video: assets.videos,
        sound: assets.sounds,
        used,
        files: requested,
      }),
    ),
    fps,
    read,
  ).pipe(Effect.withSpan(Measure.preparing.timeline))
  const { nests } = recorded
  const bindSource: Sources.Use = (value) => {
    if (nests.has(value.name) && (Assets.isImageFile(value) || Assets.isVideoFile(value))) {
      return Effect.fail(
        new Assets.UndeclaredAssetError({
          kind: Assets.isImageFile(value) ? "image" : "video",
          asset: value.name,
          file: String(value.file),
          declared: "a nest",
        }),
      )
    }
    return prepareAsset(value)
  }
  const bind = Effect.provideService(Sources.Using, bindSource)
  // A nest is drawn where a picture names it, so no file the film uses may have its name.
  for (const { id } of [...assets.images.values(), ...assets.videos.values()]) {
    if (nests.has(id)) return yield* fail(new DuplicateNameError({ kind: "nest", named: id }))
  }
  // The natural sizes layout sizes pictures by: each file's as it loads, and each nest's.
  const pictures = Laying.sizesOf(assets)
  const sizes: Laying.Sizes = { get: (name) => nests.get(name)?.size ?? pictures.get(name) }

  // A synchronous Text.layout can request a face before a label even exists.
  // Resolve those requests outside the view, then measure rooms and text again
  // if their set of faces grew. Parallel draws each collect their own requests.
  const withFonts = Effect.fnUntraced(function* (
    render: (fonts: Metrics.Fonts) => Effect.Effect<Scene.Frame, SceneTreeError>,
  ) {
    for (;;) {
      const before = assets.fonts
      const faces = new Set<Assets.FontFile>()
      const fonts = Metrics.requesting(defaults, before, faces)
      const drawn = yield* Effect.exit(
        render(fonts).pipe(
          Effect.provideService(PictureSizes, sizes),
          Effect.provideService(Videos, assets.videos),
          // A view may draw a fallback on a failed measurement. Its bindings
          // are speculative until the first missing face has been measured.
          Effect.provideService(Sources.Using, (value) => (Metrics.pending(fonts) ? Effect.void : bindSource(value))),
        ),
      )
      for (const face of faces) {
        yield* prepareAsset(face).pipe(Effect.mapError((reason) => new SceneTreeError({ reason })))
      }
      if (assets.fonts === before) return yield* drawn
    }
  })

  return { recorded, sizes, bind, withFonts }
})
