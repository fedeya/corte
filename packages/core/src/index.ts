export * as Animation from "./animation.ts"
/** The fonts, images and videos a composition declares, loaded once: `Assets.load` and the `Assets` service. */
export * as Assets from "./render/assets.ts"
export * as Audio from "./audio.ts"
export * as Captions from "./captions.ts"
export * as Composition from "./composition.ts"
/** A prepared composition to a movie: MP4, MOV, WebM or GIF, through the `Rasterizer` and FFmpeg. */
export * as Movie from "./render/movie.ts"
export * as Output from "./render/output.ts"
/** Pixels drawn by code: `Pixels.source`, a pure function from params to pixels that a frame shows with `h.pixels`. */
export * as Pixels from "./pixels.ts"
export * as Rasterizer from "./render/rasterizer.ts"
export * as Replay from "./effect-ui/replay.ts"
/** resvg as the `Rasterizer`. */
export * as Resvg from "./render/resvg.ts"
export * as Scene from "./scene.ts"
export * as Sequence from "./sequence.ts"
/** Lines said by a synthesized voice, on this machine: `Speech.say` and the `Synthesizer` service. */
export * as Speech from "./speech/speech.ts"
/** Sound effects synthesized in TypeScript, each a clip to place by frame: whooshes, impacts, clicks, chimes. */
export * as Sound from "./sound.ts"
/** 3D as a source of pixels: meshes, a world of them per frame, and a camera to draw and project it. */
export * as Space from "./space.ts"
export * as Strip from "./render/strip.ts"
export * as Svg from "./render/svg.ts"
/** The Effect UI vocabulary: `Video.view`, `Video.component` and their `h.group`, `h.rect`, `h.label`, … */
export * as Video from "./effect-ui/vocabulary.ts"
/** Renders `Video` components to the scene IR: `VideoUI.composition`, `VideoUI.shot`, `VideoUI.prerender`. */
export * as VideoUI from "./effect-ui/renderer.ts"
