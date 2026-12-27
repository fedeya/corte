import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as FileSystem from "effect/FileSystem"
import * as Layer from "effect/Layer"
import * as Option from "effect/Option"
import * as Command from "effect/cli/Command"
import * as Flag from "effect/cli/Flag"
import * as Shots from "@corte/core/internal/shots"
import * as Output from "@corte/core/internal/output"
import * as Rasterizer from "@corte/core/Rasterizer"
import * as Movie from "@corte/core/Movie"
import * as Still from "@corte/core/internal/still"
import * as Focus from "../reading/focus.ts"
import * as Region from "../reading/region.ts"
import { answer, near, written } from "../terminal/answer.ts"
import type * as Cards from "../terminal/cards/index.ts"
import { answering } from "../terminal/report.ts"
import * as Monitor from "../terminal/monitor.ts"
import * as Position from "../reading/position.ts"
import * as CliMeasure from "../measure.ts"
import { at, focus, namedShot, quality, region, sourceArgs, stillPath } from "../flags.ts"
import { stillFacts, stillOf } from "../still.ts"
import { meantAt, prepare, rasterizerFor } from "../film.ts"

const measure = Flag.Boolean("measure").pipe(
  Flag.withDescription(
    "Also build and draw the frame again, warm, three times, and say what the middle run took, what drawing it was made of, and how long each step of each world of its 3D took on the GPU: to compare a slow frame before and after a change",
  ),
  Flag.withDefault(false),
)

// What a crop was made of: the views round which, or the region asked for, and where it landed,
// as a region `--region` takes again.
// A material's number as `corte frame` prints it: no more than three places.
const round = (value: number) => Number(value.toFixed(3))
/** How much of red, green and blue a volume takes or scatters a unit, which spans any size. */
const aUnit = (coefficients: readonly [number, number, number]) =>
  coefficients.every((c) => c === 0)
    ? "nothing"
    : coefficients.map((c) => Number(c.toPrecision(3))).join(" ") + " a unit"

type Optics = NonNullable<Movie.InspectedNode["optics"]>[number]
const densityText = (density: NonNullable<NonNullable<Optics["volume"]>["density"]>) => {
  const { frame, cells, low, high, source, toObject } = density
  const label = frame === "node" ? `node ${density.node}` : frame
  const row = (start: number) =>
    toObject
      .slice(start, start + 4)
      .map((n) => Number(n.toPrecision(6)))
      .join(" ")
  return `density ${source} ${cells.join("×")} in ${label} [${low.join(", ")}] to [${high.join(", ")}] · to object [${row(0)}] [${row(4)}] [${row(8)}]`
}

const volumeText = (volume: NonNullable<Optics["volume"]>, effectiveVolume: Optics["effectiveVolume"]) =>
  [
    volume.density?.boundary === "grid" ? "free volume" : "volume",
    !volume.absorption && !volume.scattering && "clear",
    volume.absorption === false && "absorption off",
    volume.absorption &&
      `absorbs to ${volume.absorption.color} after ${volume.absorption.distance} (${aUnit(volume.absorption.coefficients)})`,
    volume.scattering === false && "scattering off",
    volume.scattering &&
      `scatters ${volume.scattering.tint} every ${volume.scattering.distance} forward ${volume.scattering.forward} (${aUnit(volume.scattering.coefficients)})`,
    volume.density && densityText(volume.density),
    !effectiveVolume && "(nothing lets light through to it)",
  ]
    .filter(Boolean)
    .join(" ")

const focusFacts = (asked: Focus.Focus, { crop, scale }: { readonly crop: Region.Region; readonly scale: number }) => ({
  ...(asked._tag === "Views" ? { views: asked.names } : {}),
  crop,
  region: Region.print(crop),
  scale,
})

export const frame = Command.make(
  "frame",
  { ...sourceArgs, at, shot: namedShot, focus, region, output: stillPath, quality, measure },
  Effect.fn("CLI.frame")(
    function* ({ film, input, nest, at, output, shot: named, focus, region, quality, measure }) {
      const cropRound = yield* Focus.asked(focus, region)
      const still = yield* stillOf(output, quality)
      const file = yield* near(film)
      const prepared = yield* Monitor.spinning(`preparing ${file}`, prepare(film, input, nest))
      const { fps } = prepared.video
      const selected = Option.isSome(named) ? yield* Shots.findShot(prepared, named.value) : undefined
      const index = yield* Shots.globalFrame(selected, yield* Position.toFrame(at, fps))
      const { scene: whole, layout, views: instances, time } = yield* Movie.inspect(prepared, index)
      const views = Focus.placed(instances)
      const points = layout.flatMap(({ node, points, texture }) =>
        Object.entries(points ?? {}).map(([name, position]) => ({
          node,
          name,
          ...position,
          ...(texture === undefined ? {} : { texture }),
        })),
      )
      // The points each image declares, where they land and which way they face; and each drawing
      // pinned at a point, with where its anchor came to and how far from it.
      const namedPoints = layout.flatMap(({ node, named, texture }) =>
        Object.entries(named ?? {}).map(([name, at]) => ({
          node,
          name,
          ...at,
          ...(texture === undefined ? {} : { texture }),
        })),
      )
      const hundredths = (value: number) => Math.round(value * 100) / 100
      const joints = layout.flatMap(({ node, joint, texture }) =>
        joint === undefined
          ? []
          : [
              {
                node,
                at: { x: hundredths(joint.at.x), y: hundredths(joint.at.y) },
                anchor: { x: hundredths(joint.anchor.x), y: hundredths(joint.anchor.y) },
                gap: hundredths(joint.gap),
                rotation: hundredths(joint.rotation),
                scale: hundredths(joint.scale),
                ...(texture === undefined ? {} : { texture }),
              },
            ],
      )
      const batches = layout.flatMap(({ node, copies, box, variants, spatialBatches }) =>
        copies === undefined
          ? (spatialBatches ?? []).map(({ at, copies, variants, placed }) => ({
              node: `${node}.${at}`,
              copies,
              box,
              variants,
              ...(placed === undefined ? {} : { placed }),
            }))
          : [{ node, copies, box, variants }],
      )
      const shapes = layout.flatMap(({ node, shapes }) =>
        (shapes ?? []).map(({ at, ...shape }) => ({ node: `${node}.${at}`, ...shape })),
      )
      const drawings = layout.flatMap(({ node, drawings }) =>
        (drawings ?? []).map(({ on, ...drawing }) => ({ node, ...drawing, on: on.map((at) => `${node}.${at}`) })),
      )
      const animations = layout.flatMap(({ node, animations }) =>
        (animations ?? []).map(({ at, ...clip }) => ({ node: `${node}.${at}`, ...clip })),
      )
      const passes = layout.flatMap(({ node, passes }) => (passes ?? []).map((pass) => ({ node, ...pass })))
      // Each Lottie the frame shows, the time it's at and the layers it shows then, front first.
      const lotties = layout.flatMap(({ node, asset, picture }) =>
        asset === undefined || picture?.layers === undefined
          ? []
          : [{ node, asset, time: picture.time ?? 0, layers: picture.layers }],
      )
      const optics = layout.flatMap(({ node, optics }) =>
        (optics ?? []).map(({ at, ...material }) => ({ node: node + "." + at, ...material })),
      )
      const layers = layout.flatMap(({ node, layers }) =>
        (layers ?? []).map(({ at, ...material }) => ({ node: node + "." + at, ...material })),
      )
      const unread = layout.flatMap(({ node, unread }) =>
        (unread ?? []).map(({ at, ...surface }) => ({ node: node + "." + at, ...surface })),
      )
      const pixelPrograms = layout.flatMap(({ node, pixelPrograms }) =>
        (pixelPrograms ?? []).map((program) => ({ node, ...program })),
      )
      const shaders = layout.flatMap(({ node, shaders }) =>
        (shaders ?? []).map(({ at, ...call }) => ({ node: node + "." + at, ...call })),
      )
      const computes = layout.flatMap(({ node, computes }) => (computes ?? []).map((run) => ({ node, ...run })))
      const morphs = layout.flatMap(({ node, morphs }) =>
        (morphs ?? []).map(({ at, ...part }) => ({ node: `${node}.${at}`, ...part })),
      )
      const anchors = layout.flatMap(({ node, anchors }) =>
        (anchors ?? []).map(({ at, ...part }) => ({ node: `${node}.${at}`, ...part })),
      )
      const details = layout.flatMap(({ node, details }) =>
        (details ?? []).map(({ at, ...part }) => ({ node: `${node}.${at}`, ...part })),
      )
      const importedCameras = layout.flatMap(({ node, importedCamera }) =>
        importedCamera ? [{ node, ...importedCamera }] : [],
      )
      const importedLights = layout.flatMap(({ node, importedLights }) =>
        (importedLights ?? []).map(({ at, ...lamp }) => ({ node: `${node}.${at}`, ...lamp })),
      )
      const lights = layout.flatMap(({ node, lights }) => (lights ?? []).map((lamp) => ({ node, ...lamp })))
      const shadowSurfaces = layout.flatMap(({ node, shadowSurfaces }) =>
        (shadowSurfaces ?? []).map(({ at, ...surface }) => ({ node: node + "." + at, ...surface })),
      )
      // The groups that say what they reflect: their surroundings, each copy from the middle of
      // its own things, which it leaves out; or the sky, inside one that reflects them.
      const reflections = layout.flatMap(({ node, reflections }) =>
        (reflections ?? []).map(({ at, ...group }) => ({ node: `${node}.${at}`, ...group })),
      )
      // Where the light from all round comes from: what's round a group, seen as its reflections
      // see it; or the sky alone, inside one lit by what's round it.
      const ambient = layout.flatMap(({ node, ambient }) =>
        (ambient ?? []).map(({ at, ...group }) => ({ node: `${node}.${at}`, ...group })),
      )
      // Each light the fog shows, and whether what's in its way shadows the fog.
      const scattering = layout.flatMap(({ node, scattering }) =>
        scattering === undefined ? [] : [{ node, ...scattering }],
      )
      // A rectangle light's size, the ways its face points and its height runs, and how bright it
      // lights where it's aimed.
      const direction = (v: ReadonlyArray<number>) => `[${v.map(round).join(", ")}]`
      const panel = (lamp: NonNullable<(typeof layout)[number]["lights"]>[number]) =>
        lamp.kind === "rectArea"
          ? [
              `${lamp.width} × ${lamp.height}`,
              `facing ${direction(lamp.facing)}`,
              `up ${direction(lamp.up)}`,
              `${lamp.color} · intensity ${lamp.intensity}`,
            ]
          : []
      const fog = layout.flatMap(({ node, scattering }) =>
        scattering === undefined
          ? []
          : [
              `${node} · fog scatters ${scattering.strength} · forward ${scattering.forward}`,
              ...scattering.lights.map((lamp) => {
                const { kind, position, scatter, shadowed, shadow } = lamp
                return [
                  node,
                  kind,
                  ...(position === undefined ? [] : [`[${position.join(", ")}]`]),
                  ...panel(lamp),
                  `scatter ${scatter}`,
                  scatter === 0
                    ? "kept out of the fog"
                    : shadow?.intensity === 0
                      ? "shadow intensity is zero"
                      : shadowed
                        ? "shadowed in the fog"
                        : kind === "spot" || kind === "point"
                          ? "lights the fog through things: give it shadow: true to have them block it"
                          : kind === "rectArea"
                            ? "lights the fog through things: shadow is off"
                            : kind === "sun"
                              ? "lights the fog through things: give the light a shadow to have them block it"
                              : "imported lights shine through objects in the fog",
                ].join(" · ")
              }),
            ],
      )
      const studio = [
        ...shadowSurfaces.map(({ node, cast, receive }) => `${node} · cast ${cast} · receive ${receive}`),
        ...layout.flatMap(({ node, lights, scattering }) =>
          scattering
            ? []
            : (lights ?? [])
                .filter(({ kind }) => kind !== "imported")
                .map((lamp) => {
                  const { kind, position, shadowed, shadow } = lamp
                  return [
                    node,
                    kind,
                    ...(position ? [`[${position.join(", ")}]`] : []),
                    ...panel(lamp),
                    shadowed ? "shadows on" : "shadows off",
                    ...(shadow
                      ? [
                          `resolution ${shadow.resolution}`,
                          `softness ${shadow.softness}`,
                          `intensity ${shadow.intensity}`,
                        ]
                      : []),
                  ].join(" · ")
                }),
        ),
        ...importedCameras.map(
          ({ node, name, position, projection }) =>
            `${node} · camera ${name} · ${projection.kind} · [${position.join(", ")}]`,
        ),
        ...importedLights.map(
          ({ node, name, kind, intensity }) =>
            `${node} · ${kind} ${name} · ${intensity} ${kind === "directional" ? "lux" : "cd"}`,
        ),
      ]
      const focused = cropRound === undefined ? undefined : yield* Focus.focus(whole, views, cropRound, index)
      const picture = focused?.picture ?? whole
      const rendering = yield* Layer.build(
        rasterizerFor(
          measure
            ? { width: Math.max(whole.width, picture.width), height: Math.max(whole.height, picture.height) }
            : picture,
        ),
      )
      const rasterizer = Context.get(rendering, Rasterizer.Rasterizer)
      const { info: device } = Context.get(rendering, Rasterizer.Device)
      const canvas = yield* rasterizer.prepare(prepared.assets)
      const drawn = yield* Monitor.spinning(
        `drawing frame ${index}`,
        Still.draw(canvas, picture, still.format, still.quality).pipe(
          Effect.catchTag(["TextWithoutFontError", "FrameLayoutError"], (error) => Effect.fail(error.inFrame(index))),
        ),
      )
      const took = measure
        ? yield* Monitor.spinning(`measuring frame ${index}`, CliMeasure.frameAlone(prepared, canvas, index))
        : undefined
      const fs = yield* FileSystem.FileSystem
      yield* Output.publish(output, (path) => fs.writeFile(path, drawn.bytes))
      const { crop, scale } = focused ?? {}
      const { width, height } = picture
      const facts = stillFacts(still.format, drawn)
      const clipLines = animations.map(({ node, copies, root, clip, time, weight, matchedTracks }) =>
        [
          node,
          ...(root === undefined ? [] : [root]),
          ...(copies === 1 ? [] : [`${copies} copies`]),
          `${clip} at ${Number(time.toPrecision(6))}s`,
          `weight ${Number(weight.toPrecision(6))}`,
          `${matchedTracks} matching ${matchedTracks === 1 ? "track" : "tracks"}`,
        ].join(" · "),
      )
      // How far a joint went, what was asked when a stop held it short, and the stop it rests on.
      const went = (
        verb: string,
        unit: string,
        joint: { readonly asked?: number; readonly stop?: "min" | "max" },
        value: number,
      ) => [
        `${verb} ${+value.toFixed(4)}${unit}${joint.asked === undefined ? "" : ` of ${+joint.asked.toFixed(4)}${unit} asked`}`,
        ...(joint.stop === undefined ? [] : [`on its ${joint.stop} stop`]),
      ]
      const anchorLines = anchors.map(({ node, copies, anchor, slide, hinge }) =>
        [
          node,
          `anchor at [${anchor.map((v) => +v.toFixed(4)).join(", ")}]`,
          ...(slide === undefined ? [] : went("slid", "", slide, slide.travel)),
          ...(hinge === undefined ? [] : went("turned", "°", hinge, hinge.angle)),
          ...(copies === 1 ? [] : [`${copies} copies`]),
        ].join(" · "),
      )
      // What each view drew of a part with levels: the level of each copy, and how tall its picture
      // was where they stood, in their own units.
      const tall = ({ least, most }: { readonly least: number; readonly most?: number }) =>
        most === undefined
          ? `picture ${+least.toFixed(3)} tall or more`
          : least === most
            ? `picture ${+least.toFixed(3)} tall`
            : `picture ${+least.toFixed(3)} to ${+most.toFixed(3)} tall`
      const limitOf = (levels: ReadonlyArray<{ readonly pictureHeight?: number }>, level: number) => {
        const limit = levels[level]?.pictureHeight
        return limit === undefined ? "any height" : `under ${limit}`
      }
      const detailLines = details.flatMap((detail) => {
        const { node, copies, levels } = detail
        const viewOf = (pass: string | undefined) => (pass === undefined ? "camera" : `pass ${pass}`)
        if (detail.chosen === "within bounds") {
          // Copies the GPU places from its own runs: what each view may draw within their bounds.
          return detail.views.map(({ pass, possible, none, pictureHeight }) =>
            [
              node,
              viewOf(pass),
              `${copies === 1 ? "1 copy" : `${copies} copies`} chosen on the GPU`,
              ...possible.map((level) => `level ${level} may draw (${limitOf(levels, level)})`),
              ...(none ? ["none may draw"] : []),
              ...(pictureHeight === undefined ? [] : [tall(pictureHeight) + " within the bounds"]),
            ].join(" · "),
          )
        }
        return detail.views.map(({ pass, drawn, none, pictureHeight }) =>
          [
            node,
            viewOf(pass),
            ...drawn.flatMap((count, level) =>
              count === 0 ? [] : [`level ${level}${copies === 1 ? "" : ` ×${count}`} (${limitOf(levels, level)})`],
            ),
            ...(none === 0 ? [] : [`none${copies === 1 ? "" : ` ×${none}`}`]),
            ...(pictureHeight === undefined ? [] : [tall(pictureHeight)]),
          ].join(" · "),
        )
      })
      const morphLines = morphs.map(({ node, name, visible, copies, targets }) =>
        [
          node,
          name,
          ...(visible ? [] : ["hidden"]),
          ...(copies === 1 ? [] : [`${copies} copies`]),
          ...targets.map((target) => `${target.name} ${target.weight}`),
        ].join(" · "),
      )
      yield* answer(
        {
          output,
          ...facts,
          frame: index,
          time,
          width,
          height,
          views,
          ...(points.length === 0 ? {} : { points }),
          ...(namedPoints.length === 0 ? {} : { namedPoints }),
          ...(joints.length === 0 ? {} : { joints }),
          ...(batches.length === 0 ? {} : { batches }),
          ...(shapes.length === 0 ? {} : { shapes }),
          ...(drawings.length === 0 ? {} : { drawings }),
          ...(lotties.length === 0 ? {} : { lotties }),
          ...(animations.length === 0 ? {} : { animations }),
          ...(importedCameras.length ? { importedCameras } : {}),
          ...(importedLights.length ? { importedLights } : {}),
          ...(lights.length ? { lights } : {}),
          ...(shadowSurfaces.length ? { shadowSurfaces } : {}),
          ...(scattering.length ? { fog: scattering } : {}),
          ...(reflections.length ? { reflections } : {}),
          ...(ambient.length ? { ambient } : {}),
          ...(optics.length ? { optics } : {}),
          ...(layers.length ? { layers } : {}),
          ...(unread.length ? { unread } : {}),
          ...(pixelPrograms.length ? { pixelPrograms } : {}),
          ...(shaders.length ? { shaders } : {}),
          ...(computes.length ? { computes } : {}),
          ...(passes.length ? { passes } : {}),
          ...(morphs.length === 0 ? {} : { morphs }),
          ...(anchors.length === 0 ? {} : { anchors }),
          ...(details.length === 0 ? {} : { details }),
          ...(focused === undefined || cropRound === undefined ? {} : { focus: focusFacts(cropRound, focused) }),
          ...(took === undefined
            ? {}
            : {
                measure: {
                  sceneMs: Number(took.sceneMs.toFixed(1)),
                  rasterMs: Number(took.rasterMs.toFixed(1)),
                  parts: took.parts
                    .filter((part) => part.ms >= 0.1)
                    .map((part) => ({ ...part, ms: Number(part.ms.toFixed(1)) })),
                  ...(CliMeasure.gpuFacts(took.gpu) === undefined ? {} : { gpu: CliMeasure.gpuFacts(took.gpu) }),
                  runs: took.runs,
                  drawnOn: CliMeasure.drawnOn(device),
                },
              }),
        },
        [
          `${output} · ${Position.describe(index, fps)} · ${width}×${height}`,
          ...points.map(
            ({ node, name, local, picture, texture }) =>
              `${node} · ${name} · local (${local.x}, ${local.y}) · ${texture === undefined ? "picture" : "texture " + texture.name} (${picture.x}, ${picture.y})`,
          ),
          ...namedPoints.map(
            ({ node, name, x, y, angle, texture }) =>
              `${node} · point ${name} · ${texture === undefined ? "picture" : "texture " + texture.name} (${x}, ${y}) · facing ${angle}°`,
          ),
          ...joints.map(
            ({ node, at, anchor, gap, rotation, scale, texture }) =>
              `${node} · pinned at ${texture === undefined ? "picture" : "texture " + texture.name} (${at.x}, ${at.y}) · anchor (${anchor.x}, ${anchor.y}) · ${gap} px apart${rotation === 0 ? "" : ` · turned ${rotation}°`}${scale === 1 ? "" : ` · scaled ×${scale}`}`,
          ),
          ...batches.map((batch) =>
            [
              `${batch.node} · ${batch.copies} copies`,
              ...(batch.variants ?? []).map(({ name, copies }) => `${name} × ${copies}`),
              // Copies placed on the GPU: where each column comes from.
              ...("placed" in batch && batch.placed !== undefined
                ? [
                    "placed on the GPU",
                    ...(["position", "rotation", "scale", "tint"] as const).flatMap((lane) => {
                      const from = batch.placed?.[lane]
                      return from === undefined ? [] : [`${lane} ${from}`]
                    }),
                  ]
                : []),
            ].join(" · "),
          ),
          ...shapes.map((item) =>
            [
              item.node,
              item.kind,
              ...(item.wall
                ? [
                    `wall ${item.wall.thickness} ${item.wall.side ?? "back"}`,
                    ...Object.entries(item.wall.names ?? {}).map(([side, name]) => side + " " + name),
                  ]
                : []),
              ...(item.kind === "isosurface"
                ? [
                    item.source,
                    item.cells.join("×") + " " + item.samples,
                    `inside ${item.inside} ${item.level}`,
                    `${(item.bytes / 1024).toFixed(1)} KiB`,
                  ]
                : []),
              ...(item.kind === "ribbon" ? [`${item.points} points`] : []),
              ...(item.kind === "points"
                ? [
                    item.shape,
                    `${item.count} points`,
                    `${item.diameter[0] === item.diameter[1] ? +item.diameter[0].toFixed(4) : item.diameter.map((v) => +v.toFixed(4)).join(" to ")} wide`,
                    ...(item.colored ? ["colored"] : []),
                    ...(item.faded ? ["faded"] : []),
                    `${(item.bytes / 1024).toFixed(1)} KiB`,
                    `box [${item.low.map((v) => +v.toFixed(3)).join(", ")}] to [${item.high.map((v) => +v.toFixed(3)).join(", ")}]`,
                    ...(item.packed === undefined
                      ? []
                      : [
                          "packed on the GPU from " +
                            Object.entries(item.packed)
                              .map(([lane, from]) => `${lane} ${from}`)
                              .join(", "),
                        ]),
                  ]
                : []),
              ...(item.kind === "sprite" ? [item.shape] : []),
              ...(item.kind === "text" ? [JSON.stringify(item.text), item.font] : []),
              ...(item.kind === "piece"
                ? [
                    `h.${item.operation} operand ${item.operand + 1} of ${item.of}`,
                    item.label,
                    item.triangles === 0 ? "no faces in the result" : `${item.triangles} triangles`,
                  ]
                : []),
              ...(item.copies === 1 ? [] : [`${item.copies} copies`]),
            ].join(" · "),
          ),
          ...lotties.map(({ node, asset, time, layers }) =>
            [
              node,
              `Lottie ${asset} at ${Number(time.toPrecision(6))}s`,
              layers.length === 0 ? "shows no layer" : `shows ${layers.join(", ")}`,
            ].join(" · "),
          ),
          ...drawings.map(({ node, name, width, height, as, sampling, on }) =>
            [
              `${node} · ${name}`,
              `${width}×${height}`,
              ...(sampling === "pixelated" ? [sampling] : []),
              `${as === "normalMap" ? "relief" : as === "data" ? "data" : "color"} of ${on.join(", ")}`,
            ].join(" · "),
          ),
          ...computes.map(({ node, program, count, attributes, outputs, simulation }) =>
            [
              simulation === undefined
                ? `${node} · computes ${program} over ${count} elements`
                : `${node} · steps ${program} over ${count} elements, ${simulation.rate} a second · reads step ${simulation.step} of ${simulation.steps} (${+(simulation.step / simulation.rate).toFixed(3)} s in)${
                    simulation.toward > 0 ? `, ${+simulation.toward.toFixed(3)} toward the next` : ""
                  }${simulation.step >= simulation.steps ? ", past its end: it holds its last step" : ""} · state ${(simulation.stateBytes / 1024).toFixed(1)} KiB a step`,
              ...attributes.map(({ name, from, bytes }) =>
                from === "array"
                  ? `reads ${name} (${(bytes / 1024).toFixed(1)} KiB array)`
                  : `reads ${name} from ${from}`,
              ),
              ...outputs.map(
                ({ name, size, bytes, bounds }) =>
                  `${simulation === undefined ? "writes" : "holds"} ${name} ${count}×${size} (${(bytes / 1024).toFixed(1)} KiB on the GPU${
                    bounds === undefined
                      ? ""
                      : `, within [${bounds.low.map((v) => +v.toFixed(4)).join(", ")}] to [${bounds.high.map((v) => +v.toFixed(4)).join(", ")}]`
                  })`,
              ),
            ].join(" · "),
          ),
          ...optics.flatMap(({ node, surface, volume, effectiveVolume }) =>
            volume?.density ? [[node, surface, volumeText(volume, effectiveVolume)].filter(Boolean).join(" · ")] : [],
          ),
          ...clipLines,
          ...morphLines,
          ...anchorLines,
          ...studio,
          ...fog,
          ...reflections.map((entry) => {
            const { node, reflects, copies, things } = entry
            return [
              entry.reflects === "mirror"
                ? `${node} · mirror · strength ${entry.strength} · roughness ${entry.roughness} · blur ${entry.blur}px${entry.excluded.length ? " · excludes " + entry.excluded.join(", ") : ""}`
                : reflects === "sky"
                  ? `${node} · reflects the sky`
                  : reflects === "planar"
                    ? `${node} · reflects the scene across its rest plane`
                    : `${node} · reflects its surroundings, seen from the middle of its ${things} ${things === 1 ? "thing" : "things"}, which it leaves out`,
              ...(copies === 1 ? [] : [`${copies} copies, each from where it is`]),
            ].join(" · ")
          }),
          ...ambient.map(({ node, from, copies, things }) =>
            [
              from === "sky"
                ? `${node} · lit from all round by the sky alone`
                : `${node} · lit from all round by its surroundings, seen from the middle of its ${things} ${things === 1 ? "thing" : "things"}, which it leaves out`,
              ...(copies === 1 ? [] : [`${copies} copies, each from where it is`]),
            ].join(" · "),
          ),
          ...(crop === undefined || cropRound === undefined
            ? []
            : [
                `${cropRound._tag === "Views" ? `${cropRound.names.join(", ")}: ` : ""}${Region.print(crop)} of the frame, ${scale}×`,
              ]),
          ...(took === undefined
            ? []
            : [
                `Took scene ${took.sceneMs.toFixed(1)}ms + raster ${took.rasterMs.toFixed(1)}ms, warm, the middle of ${took.runs}${
                  took.parts.length === 0
                    ? ""
                    : ` (${took.parts
                        .filter((part) => part.ms >= 0.1)
                        .map(
                          (part) =>
                            `${part.kind}${part.name === undefined ? "" : ` ${part.name}`} ${part.ms.toFixed(1)}ms`,
                        )
                        .join(" · ")})`
                }`,
                ...CliMeasure.gpuLines(took.gpu),
                CliMeasure.drawnOnLine(device),
              ]),
          ...facts.warnings.map((warning) => `Warning: ${warning}`),
        ],
        Effect.gen(function* () {
          const shot = Shots.shotAt(prepared.shots, index)
          // The file as written, decoded: a card without it if it can't be.
          const shown = yield* Effect.option(drawn.preview)
          const card: Cards.Shown = {
            _tag: "Frame",
            file,
            ...(shot === undefined ? {} : { shot: shot.key }),
            ...(Option.isSome(shown) ? { picture: { png: shown.value, width, height } } : {}),
            frame: index,
            fps,
            width,
            height,
            written: yield* written(output),
            warnings: facts.warnings,
            animations: clipLines,
            passes: passes.map(({ node, name, outputs, mirrored }) =>
              [node, name, mirrored ? "mirror" : "camera", outputs.join(", ")].join(" · "),
            ),
            optics: optics.map(
              ({
                node,
                surface,
                opacity,
                transmission,
                effectiveTransmission,
                transmissionVariesBy,
                ior,
                thickness,
                dispersion,
                effectiveDispersion,
                volume,
                effectiveVolume,
                roughness,
                metalness,
                unlit,
                matte,
              }) =>
                [
                  node,
                  surface,
                  "opacity " + opacity,
                  "transmission " + transmission,
                  transmissionVariesBy === undefined
                    ? "effective " + effectiveTransmission
                    : "varies across it by its " + transmissionVariesBy.join(", "),
                  "ior " + ior,
                  "thickness " + thickness,
                  dispersion > 0 && "dispersion " + dispersion + " (effective " + effectiveDispersion + ")",
                  volume !== undefined && volumeText(volume, effectiveVolume),
                  "roughness " + roughness,
                  "metalness " + metalness,
                  unlit && "unlit",
                  matte && "matte",
                ]
                  .filter(Boolean)
                  .join(" · "),
            ),
            layers: [
              ...layers.map(({ node, surface, anisotropy, iridescence, sheen, maps, ignored }) =>
                [
                  node,
                  surface,
                  anisotropy &&
                    `anisotropy ${round(anisotropy.strength)} at ${round(anisotropy.rotation)}° along the ${anisotropy.along === "none" ? "mesh's missing tangents: round" : anisotropy.along}`,
                  iridescence &&
                    `iridescence ${round(iridescence.strength)} · film ior ${round(iridescence.ior)} · ${typeof iridescence.thickness === "number" ? round(iridescence.thickness) : iridescence.thickness.map(round).join("–")} nm`,
                  sheen &&
                    `sheen ${sheen.color} at ${round(sheen.strength)} · sheen roughness ${round(sheen.roughness)}`,
                  maps && "maps: " + maps.join(", "),
                  ignored && ignored.map(({ layer, because }) => `${layer} not drawn: ${because}`).join(" · "),
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
              ...unread.flatMap(({ node, surface, notes }) =>
                notes.map((note) => [node, surface, "not drawn: " + note].filter(Boolean).join(" · ")),
              ),
            ],
            shaders: [
              ...pixelPrograms.map(({ node, name, inputs }) =>
                [
                  node,
                  "SkSL",
                  name,
                  ...Object.entries(inputs).map(
                    ([key, v]) =>
                      key +
                      "=" +
                      (v.kind === "picture"
                        ? "picture"
                        : v.kind === "grid"
                          ? "grid " + v.cells.join("×")
                          : `list of ${v.count} (max ${v.max})`),
                  ),
                ].join(" · "),
              ),
              ...shaders.map(({ node, name, surface, params, camera, data, attributes }) =>
                [
                  node,
                  surface,
                  name,
                  JSON.stringify(params),
                  ...(attributes ?? []).map(
                    (a) =>
                      a.name +
                      " " +
                      a.step +
                      " " +
                      a.count +
                      "×" +
                      a.size +
                      (a.computed === undefined ? " (" + a.bytes + " B)" : " from " + a.computed),
                  ),
                  ...Object.entries(camera).map(([key, value]) => key + "=" + value),
                  ...Object.entries(data ?? {}).map(([key, given]) =>
                    given.kind === "picture"
                      ? `${key}=${given.picture} (${given.read})`
                      : given.kind === "list"
                        ? `${key}=list of ${given.count}`
                        : given.kind === "grids"
                          ? `${key}=${given.grids.length} grids`
                          : `${key}=grid ${given.cells.join("×")} from [${given.low.join(", ")}] to [${given.high.join(", ")}]${given.at === "corners" ? " on corners" : ""}${given.edge === "clamp" ? "" : " " + given.edge}`,
                  ),
                ]
                  .filter(Boolean)
                  .join(" · "),
              ),
            ],
            morphs: morphLines,
            anchors: anchorLines,
            details: detailLines,
            studio,
            fog,
            ...(took === undefined ? {} : { measure: took }),
          }
          return card
        }),
      )
    },
    (effect) => effect.pipe(Effect.scoped, meantAt, answering),
  ),
).pipe(
  Command.withDescription("Render a single frame to a picture: PNG, JPEG or WebP, by the output's extension"),
  Command.withExamples([
    { command: "corte frame Film.ts --at 90 --output out/frame.png", description: "Frame 90 of the film" },
    { command: "corte frame Film.ts --at 1.6s --output out/thud.png", description: "The frame 1.6 seconds in" },
    {
      command: "corte frame Film.ts --at 2812 --output out/slow.png --measure --json",
      description: "What a slow frame takes to build and draw, and its parts",
    },
    {
      command: "corte frame Film.ts --shot title --at 0 --output out/title.png --json",
      description: "The first frame of the shot keyed title, and where each view landed on it",
    },
    {
      command: "corte frame Film.ts --at 3.05s --focus Hand,Hose --output out/hand.png",
      description: "Where the arm meets its glove, up close",
    },
    {
      command: "corte frame Film.ts --at 2s --region 560x420+0+340 --output out/screen.png",
      description: "A part of the frame no view holds, 560 by 420 pixels from x 0 and y 340, at full size",
    },
    {
      command: "corte frame Card.ts --at 0 --output public/og.jpg --quality 80",
      description: "A still for a page, as a JPEG a fraction of the PNG's size",
    },
  ]),
)
