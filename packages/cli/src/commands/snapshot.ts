import * as Console from "effect/Console"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Option from "effect/Option"
import * as Path from "effect/Path"
import * as Schema from "effect/Schema"
import * as Digest from "effect/crypto/Digest"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Composition from "@corte/core/Composition"
import * as Scenes from "@corte/core/internal/scenes"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Still from "@corte/core/internal/still"
import * as Snapshot from "../reading/snapshot.ts"
import * as Answer from "../terminal/answer.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering, Json } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import { backend, namedScene, sourceArgs } from "../flags.ts"
import { meantAt, prepare, rasterizer } from "../film.ts"

const snapshotFolder = Flag.Directory("snapshots").pipe(
  Flag.withDescription("Where the approved frames are kept; by default snapshots/<Film> next to the film"),
  Flag.optional,
)

/** No manifest where a check or a forget looks: nothing was approved there yet. */
class NoSnapshotsError extends Schema.TaggedError<NoSnapshotsError>("corte/cli/NoSnapshotsError")("NoSnapshotsError", {
  folder: Schema.String,
}) {
  override get message(): string {
    return `No frames approved in ${this.folder}: approve some first with corte snapshot save`
  }
}

/** `corte snapshot check` found frames that aren't as approved: its report is out already. */
class SnapshotMismatch extends Schema.TaggedError<SnapshotMismatch>("corte/cli/SnapshotMismatch")("SnapshotMismatch", {
  message: Schema.String,
  reported: Schema.Literal(true),
}) {}

/** The folder a film's approved frames are in, its manifest, and the manifest's path to the film. */
const snapshotsOf = Effect.fnUntraced(function* (composition: string, chosen: Option.Option<string>) {
  const path = yield* Path.Path
  const film = path.resolve(composition)
  const stem = path.basename(film).replace(/\.[^.]+$/, "")
  const folder = Option.isSome(chosen) ? path.resolve(chosen.value) : path.join(path.dirname(film), "snapshots", stem)
  return { folder, manifest: path.join(folder, "manifest.json"), film: path.relative(folder, film), stem }
})

/** The manifest in a folder, none if nothing was approved there. */
const readManifest = Effect.fnUntraced(function* (file: string) {
  const fs = yield* FileSystem.FileSystem
  if (!(yield* fs.exists(file))) return Option.none<Snapshot.Manifest>()
  return Option.some(yield* Schema.decodeEffect(Snapshot.ManifestJson)(yield* fs.readFileString(file)))
})

const writeManifest = Effect.fnUntraced(function* (file: string, manifest: Snapshot.Manifest) {
  const fs = yield* FileSystem.FileSystem
  yield* fs.writeFileString(file, `${JSON.stringify(manifest, null, 2)}\n`)
})

/** What tells this film's frames from another's of the same file: its input and its nest. */
const inputDigest = Effect.fnUntraced(function* (input: Option.Option<unknown>, nest: Option.Option<string>) {
  const digest = yield* Digest.Digest
  const said = JSON.stringify({ input: Option.getOrNull(input), nest: Option.getOrNull(nest) })
  return (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(said))).slice(0, 12)
})

const snapshotSave = Command.make(
  "save",
  {
    ...sourceArgs,
    scene: namedScene,
    frames: Flag.String("frames").pipe(
      Flag.withSchema(Position.PositionList),
      Flag.withDescription(
        "The frames to approve, comma separated (local to --scene): frames, seconds or timecodes, 0,20,1.5s",
      ),
    ),
    snapshots: snapshotFolder,
    backend,
  },
  Effect.fn("CLI.snapshotSave")(
    function* ({ composition, input, nest, scene, frames, snapshots }) {
      const file = yield* near(composition)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps, width, height } = prepared.video
      const where = yield* snapshotsOf(composition, snapshots)
      const selected = Option.isSome(scene) ? yield* Scenes.findScene(prepared, scene.value) : undefined
      const digest = yield* inputDigest(input, nest)
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      yield* fs.makeDirectory(where.folder, { recursive: true })
      const drawer = yield* Rasterizer.Rasterizer
      const canvas = yield* drawer.prepare(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `approving ${frames.length} ${frames.length === 1 ? "frame" : "frames"}`,
        Effect.forEach(frames, (position) =>
          Effect.gen(function* () {
            const index = yield* Scenes.globalFrame(selected, yield* Position.toFrame(position, fps))
            const picture = yield* prepared.sceneAt(index)
            // Each frame by the shot it's in, so a shot added before it doesn't lose it.
            const shot =
              selected ??
              prepared.scenes.find(
                ({ startFrame, durationInFrames }) => index >= startFrame && index < startFrame + durationInFrames,
              )
            const at = { ...(shot === undefined ? {} : { shot: shot.name }), frame: index - (shot?.startFrame ?? 0) }
            const png = yield* canvas
              .png(picture)
              .pipe(
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError", "FrameLayoutError"], (error) =>
                  Effect.fail(error.inFrame(index)),
                ),
              )
            const name = Snapshot.fileOf(at)
            const sample: Snapshot.Sample = {
              ...at,
              filmFrame: index,
              file: name,
              width,
              height,
              fps,
              backend: drawer.backend,
              input: digest,
            }
            return { sample, png }
          }),
        ),
      )
      // Nothing is written until every frame is drawn: a frame that fails leaves the approvals as
      // they were. Each picture goes in under a name of its own, then takes the approved one's place.
      // A frame asked for twice, as `0,0` or `0,0.01s` at 10 fps, is approved once.
      const unique = [...new Map(drawn.map((each) => [each.sample.file, each])).values()]
      const before = yield* readManifest(where.manifest)
      yield* Effect.forEach(unique, ({ sample, png }) =>
        fs.writeFile(path.join(where.folder, `${sample.file}.new`), png),
      )
      yield* Effect.forEach(unique, ({ sample }) =>
        fs.rename(path.join(where.folder, `${sample.file}.new`), path.join(where.folder, sample.file)),
      )
      const saved = unique.map(({ sample }) => sample)
      const samples = Snapshot.merge(Option.match(before, { onNone: () => [], onSome: (kept) => kept.samples }), saved)
      yield* writeManifest(where.manifest, { version: 1, film: where.film, samples })
      const folder = yield* near(where.folder)
      yield* answer(
        { folder, manifest: yield* near(where.manifest), saved, approved: samples.length },
        [
          ...saved.map(
            (sample) =>
              `approved ${Snapshot.keyOf(sample)}, frame ${sample.filmFrame} of the film: ${path.join(folder, sample.file)}`,
          ),
          `${samples.length} ${samples.length === 1 ? "frame" : "frames"} approved in ${folder}`,
        ],
        Effect.gen(function* () {
          const card: Cards.Shown = {
            _tag: "Snapshot",
            file,
            command: "snapshot save",
            rows: saved.map((sample) => ({
              mark: "done" as const,
              text: `approved ${Snapshot.keyOf(sample)}, frame ${sample.filmFrame} of the film`,
            })),
            summary: `${samples.length} ${samples.length === 1 ? "frame" : "frames"} approved`,
            written: yield* written(where.manifest),
          }
          return card
        }),
      )
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription(
    "Approve frames: keep each as a PNG, by the shot it's in and its frame there, to check the film against after an edit; saving one again approves it as it is now",
  ),
  Command.withExamples([
    {
      command: "corte snapshot save Film.ts --scene ending --frames 0,2s,last",
      description: "Approve three frames of the shot named ending",
    },
    {
      command: "corte snapshot save Film.ts --frames 0,300,1200",
      description: "Approve frames of the film, each kept by the shot it's in",
    },
  ]),
)

const snapshotCheck = Command.make(
  "check",
  {
    ...sourceArgs,
    snapshots: snapshotFolder,
    diffs: Flag.Directory("diffs").pipe(
      Flag.withDescription(
        "Where to write each changed frame, approved and now side by side; by default out/snapshots/<Film>",
      ),
      Flag.optional,
    ),
    tolerance: Flag.Finite("tolerance").pipe(
      Flag.withSchema(Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))),
      Flag.withDescription("The share of a frame's pixels that may differ and still pass, from 0 to 1; 0 by default"),
      Flag.withDefault(0),
    ),
    backend,
  },
  Effect.fn("CLI.snapshotCheck")(
    function* ({ composition, input, nest, snapshots, diffs, tolerance }) {
      const json = yield* Json
      const file = yield* near(composition)
      const where = yield* snapshotsOf(composition, snapshots)
      const manifest = yield* readManifest(where.manifest)
      if (Option.isNone(manifest)) return yield* new NoSnapshotsError({ folder: yield* near(where.folder) })
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(composition, input, nest))
      const { fps, width, height, durationInFrames } = prepared.video
      const drawer = yield* Rasterizer.Rasterizer
      // The rasterizer that draws now, as chosen: asked for, or the one this machine has.
      const now = { width, height, fps, backend: drawer.backend, input: yield* inputDigest(input, nest) }
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const out = Option.isSome(diffs) ? path.resolve(diffs.value) : path.resolve("out", "snapshots", where.stem)
      const canvas = yield* drawer.prepare(prepared.assets)
      const results = yield* Monitor.spinning(
        `checking ${manifest.value.samples.length} approved frames`,
        Effect.forEach(manifest.value.samples, (sample) =>
          Effect.gen(function* () {
            const shot =
              sample.shot === undefined ? undefined : prepared.scenes.find(({ name }) => name === sample.shot)
            const missing = (
              reason: "shot_gone" | "past_shot_end" | "past_film_end" | "picture_gone",
              message: string,
            ): Snapshot.Result => ({ status: "missing", sample, reason, message })
            if (sample.shot !== undefined && shot === undefined) {
              return missing("shot_gone", `the film has no shot named ${sample.shot} now`)
            }
            if (shot !== undefined && sample.frame >= shot.durationInFrames) {
              return missing(
                "past_shot_end",
                `${shot.name} is ${shot.durationInFrames} frames now, and this was its frame ${sample.frame}`,
              )
            }
            const filmFrame = (shot?.startFrame ?? 0) + sample.frame
            if (filmFrame >= durationInFrames) {
              return missing(
                "past_film_end",
                `the film is ${durationInFrames} frames now, and this was its frame ${filmFrame}`,
              )
            }
            const reference = path.join(where.folder, sample.file)
            if (!(yield* fs.exists(reference))) {
              return missing("picture_gone", `its picture ${sample.file} isn't in the folder`)
            }
            const differs = Snapshot.differences(sample, now)
            if (differs.length > 0) return { status: "incomparable", sample, differs } satisfies Snapshot.Result
            const index = Composition.FrameIndex.make(filmFrame)
            const expected = yield* Still.decode("png", yield* fs.readFile(reference))
            const actual = yield* canvas
              .rgba(yield* prepared.sceneAt(index))
              .pipe(
                Effect.catchTag(["OutOfReachError", "TextWithoutFontError", "FrameLayoutError"], (error) =>
                  Effect.fail(error.inFrame(index)),
                ),
              )
            if (expected.width !== width || expected.height !== height) {
              const differs = [`size: its picture is ${expected.width}×${expected.height}, the film ${width}×${height}`]
              return { status: "incomparable", sample, differs } satisfies Snapshot.Result
            }
            const difference = Snapshot.compare(expected.rgba, actual, width)
            if (difference.pixels <= tolerance && (tolerance > 0 || difference.box === undefined)) {
              return { status: "unchanged", sample, filmFrame, difference } satisfies Snapshot.Result
            }
            yield* fs.makeDirectory(out, { recursive: true })
            const diff = path.join(out, sample.file.replace(/\.png$/, ".diff.png"))
            yield* fs.writeFile(diff, Still.toPng(Snapshot.sideBySide(expected.rgba, actual, width, height)))
            return {
              status: "changed",
              sample,
              filmFrame,
              difference,
              diff: yield* near(diff),
            } satisfies Snapshot.Result
          }),
        ),
      )
      const count = (status: Snapshot.Result["status"]) => results.filter((result) => result.status === status).length
      const counts = {
        unchanged: count("unchanged"),
        changed: count("changed"),
        missing: count("missing"),
        incomparable: count("incomparable"),
      }
      const report = { folder: yield* near(where.folder), counts, samples: results }
      const failing = results.length - counts.unchanged
      const summary =
        failing === 0
          ? `All ${results.length} approved frames as approved`
          : `${failing} of ${results.length} approved frames not as approved: ${counts.changed} changed, ${counts.missing} missing, ${counts.incomparable} not comparable`
      const lines = [...results.map(Snapshot.describe), summary]
      const card = Effect.gen(function* () {
        const first = results.find((result) => result.status === "changed")
        const picture =
          first === undefined
            ? Option.none()
            : Option.flatMap(yield* Effect.option(fs.readFile(path.resolve(first.diff))), Answer.picture)
        const shown: Cards.Shown = {
          _tag: "Snapshot",
          file,
          command: "snapshot check",
          rows: results.map((result) => ({
            mark:
              result.status === "unchanged"
                ? ("done" as const)
                : result.status === "changed"
                  ? ("wrong" as const)
                  : ("warn" as const),
            text: Snapshot.describe(result),
          })),
          summary,
          ...(Option.isSome(picture) ? { picture: picture.value } : {}),
        }
        return shown
      })
      if (failing === 0) return yield* answer(report, lines, card)
      const message = `${summary}. Look at each diff; approve what was meant with corte snapshot save, and fix the rest`
      if (json) yield* Console.log(JSON.stringify({ ok: false, code: "snapshot_mismatch", message, ...report }))
      else yield* answer(report, lines, card)
      return yield* new SnapshotMismatch({ message, reported: true })
    },
    (effect, { backend }) => effect.pipe(Effect.provide(rasterizer(backend)), Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription(
    "Check a film against its approved frames: draw only those, each at its frame in its shot, and say which are unchanged, changed (with a picture of the change), missing or not comparable; fails unless all are as approved",
  ),
  Command.withExamples([
    { command: "corte snapshot check Film.ts --json", description: "After an edit: did the approved frames survive?" },
    {
      command: "corte snapshot check Film.ts --tolerance 0.001",
      description: "Let a thousandth of each frame's pixels differ",
    },
  ]),
)

const snapshotForget = Command.make(
  "forget",
  {
    composition: sourceArgs.composition,
    scene: Flag.String("scene").pipe(
      Flag.withDescription(
        "The shot whose approved frames to forget; without it, those of a film whose frames aren't in named shots",
      ),
      Flag.optional,
    ),
    frames: Flag.String("frames").pipe(
      Flag.withSchema(
        Schema.String.check(Schema.isPattern(/^\d+(,\d+)*$/, { message: "Frames in the shot, comma separated: 0,30" })),
      ),
      Flag.withDescription("Only these frames (of the shot, with --scene), comma separated; all of them without it"),
      Flag.optional,
    ),
    snapshots: snapshotFolder,
  },
  Effect.fn("CLI.snapshotForget")(
    function* ({ composition, scene, frames, snapshots }) {
      const file = yield* near(composition)
      const where = yield* snapshotsOf(composition, snapshots)
      const manifest = yield* readManifest(where.manifest)
      if (Option.isNone(manifest)) return yield* new NoSnapshotsError({ folder: yield* near(where.folder) })
      const forgotten = Snapshot.chosen(
        manifest.value.samples,
        Option.getOrUndefined(scene),
        Option.getOrUndefined(Option.map(frames, (list) => list.split(",").map(Number))),
      )
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const samples = manifest.value.samples.filter((sample) => !forgotten.includes(sample))
      // The manifest first: a picture left behind is only a file, an approval without one a failure.
      yield* writeManifest(where.manifest, { ...manifest.value, samples })
      yield* Effect.forEach(forgotten, (sample) => fs.remove(path.join(where.folder, sample.file), { force: true }))
      const lines = [
        ...forgotten.map((sample) => `forgot ${Snapshot.keyOf(sample)}`),
        `${samples.length} ${samples.length === 1 ? "frame" : "frames"} approved`,
      ]
      yield* answer(
        { forgotten: forgotten.map(Snapshot.keyOf), approved: samples.length },
        lines,
        Effect.succeed<Cards.Shown>({
          _tag: "Snapshot",
          file,
          command: "snapshot forget",
          rows: forgotten.map((sample) => ({ mark: "done" as const, text: `forgot ${Snapshot.keyOf(sample)}` })),
          summary: lines.at(-1) ?? "",
        }),
      )
    },
    Effect.scoped,
    answering,
  ),
).pipe(
  Command.withDescription(
    "Forget approved frames of a shot, or of a film without shots, all of them or some: for what was cut or shortened on purpose, after a check says they're missing",
  ),
)

export const snapshot = Command.make("snapshot").pipe(
  Command.withDescription(
    "Approve frames, and check a film against them after an edit: save, check, forget. A check draws only the approved frames",
  ),
  Command.withSubcommands([snapshotSave, snapshotCheck, snapshotForget]),
)
