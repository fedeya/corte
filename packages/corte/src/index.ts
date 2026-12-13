export * from "@corte/assets"
export * from "@corte/core"
/**
 * The fonts, images, videos and sound files a film declares, loaded once: `Assets.sound`,
 * `Assets.load` and the `Assets` service.
 *
 * @category rendering
 */
export * as Assets from "./Assets.ts"
/**
 * A film, from its timeline to its frames. The timeline is an Effect run in film time: `Film.shot`
 * puts a view on screen, `Film.overlay` draws over it, `Film.now` and `Film.until` read and wait on
 * the film's clock. `Film.make` makes a film of it, a value `Film.provide` gives services and
 * `Film.entry` checks for the command, and `Film.prepare` prepares one to render: its frames by
 * number, its shots and its layout.
 *
 * @category authoring
 */
export * as Film from "./Film.ts"
/**
 * Measure, cut and edit vector paths. Combine and offset filled regions. Both can be read from SVG
 * path data and drawn with `h.path.source`.
 *
 * @category authoring
 */
export * as Path from "./Path.ts"
/**
 * Place points on a grid, along a path or inside a filled area. Each has an identity to key
 * variation by, whether it places a drawing, starts a motion or sets a control point.
 *
 * @category authoring
 */
export * as Points from "./Points.ts"
/**
 * 3D views with meshes, materials and lights. Compose the parts under a camera,
 * animate them on the film clock and draw the world with `h.space`.
 *
 * @category authoring
 */
export * as Space from "./Space.ts"
/**
 * Transitions between shots of a film: `Transition.make` defines one as a pure `Video` view from
 * `{ outgoing, incoming, progress }`, and the six classics — `Transition.fade`, `Transition.wipe`,
 * `Transition.slide`, `Transition.iris`, `Transition.slice`, `Transition.zoom` — are built on top
 * of it, so any of them can be copied out and changed.
 *
 * @category authoring
 */
export * as Transition from "./Transition.ts"
export * from "@corte/motion"
export * from "@corte/rigging"
/**
 * ElevenLabs' voices, to cast a film's voice with as `Speech.model` casts a local one:
 * `ElevenLabs.voice("voice-id", { model: "eleven_v3", language: "es" })`. It acts an intensity, and
 * keeps each take in corte's cache, so a line is paid for once; new lines need `ELEVENLABS_API_KEY`.
 *
 * @category authoring
 */
export * as ElevenLabs from "./ElevenLabs.ts"
/**
 * A film's voices and what says their lines: `Speech.Voice`, a role; `Speech.model`, a model that
 * runs on this machine; and `Speech.cached`, an engine of your own whose takes corte keeps.
 *
 * @category authoring
 */
export * as Speech from "./Speech.ts"
/**
 * Skia draws frames on the CPU or GPU. Its layers provide the `Rasterizer` service.
 *
 * @category rendering
 */
export * as Skia from "@corte/skia"
