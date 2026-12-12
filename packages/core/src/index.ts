/**
 * Progress, interpolation, springs and noise: plain math on a frame number.
 *
 * @category authoring
 */
export * as Animation from "./animation.ts"
/**
 * The fonts, images, videos and sound files a film declares, loaded once: `Assets.sound`,
 * `Assets.load` and the `Assets` service.
 *
 * @category rendering
 */
export * as Assets from "./render/assets.ts"
/**
 * A film's subtitles, from the lines its voices say: burned into the frames, drawn by `Captions.box()`
 * or a view taking `Captions.Cue` as props, or exported as SRT and WebVTT.
 *
 * @category authoring
 */
export * as Captions from "./captions.ts"
/**
 * The laid-out film as Effect UI shared state, for the views that read across time, such as a cold
 * open that shows a later shot: `Cut.find` and `Cut.at`. It reads a moment as a picture shows it, by
 * the frame it falls in; a shot's `start` and `end` are exact, as the film's `Timing` is.
 *
 * @category authoring
 */
export * as Cut from "./cut.ts"
/**
 * Move the points of a drawing or a 3D mesh from their original positions.
 *
 * @category authoring
 */
export * as Deform from "./deform.ts"
/**
 * Reusable timing curves for animation, transitions and audio, with presets, cubic Bézier and
 * curves made of segments or sampled from a function.
 *
 * @category authoring
 */
export * as Easing from "./easing.ts"
/**
 * Layer filters. Apply `Filters.Grain.with({ amount: 0.08 })` beside a film's own `Pixels.filter`.
 *
 * @category authoring
 */
export * as Filters from "./filters.ts"
/**
 * A film, from its timeline to its frames. The timeline is an Effect run in film time: `Film.shot`
 * puts a view on screen, `Film.overlay` draws over it, `Film.now` and `Film.until` read and wait on
 * the film's clock. `Film.make` makes a film of it, a value `Film.provide` gives services and
 * `Film.entry` checks for the command, and `Film.prepare` prepares one to render: its frames by
 * number, its shots and its layout.
 *
 * @category authoring
 */
export * as Film from "./film.ts"
/**
 * ElevenLabs' voices, to cast a film's voice with as `Speech.model` casts a local one:
 * `ElevenLabs.voice("voice-id", { model: "eleven_v3", language: "es" })`. It acts an intensity, and
 * keeps each take in corte's cache, so a line is paid for once; new lines need `ELEVENLABS_API_KEY`.
 *
 * @category authoring
 */
export * as ElevenLabs from "./eleven-labs.ts"
/**
 * A catalog of sound effects, as `GoogleFonts` is of fonts: `Foley.whoosh()`, `Foley.impact()`,
 * `Foley.kaching({ strikes: 1 })`, …, each made with `Sound.make` from corte's public API, so any of
 * them can be copied out and changed. Play one with `Sound.play`.
 *
 * @category authoring
 */
export * as Foley from "./foley.ts"
/**
 * Footage in a film: a clip of a video, its picture and its sound placed together in film time
 * by `Footage.play`, trimmed and sped up from one mapping that a view's `h.video.clip` draws.
 *
 * @category authoring
 */
export * as Footage from "./footage.ts"
/**
 * A catalog of what a sound or a line goes through, as `Foley` is of effects: `Futz.telephone()`,
 * `Futz.hall()`, `Futz.monster({ semitones: -9 })`, …, each a chain of `Mix` filters for `filters`,
 * so any of them can be copied out and changed, and two put in a row.
 *
 * @category authoring
 */
export * as Futz from "./futz.ts"
/**
 * Google Fonts' families, one function each, named as \`next/font/google\` names them: \`Inter()\`,
 * \`Press_Start_2P()\`, \`Lora({ weight: 500, style: "italic" })\`. Each call is one face, an
 * \`Assets.FontFile\` for \`assets.fonts\`, downloaded once into corte's cache when the assets load.
 *
 * @category authoring
 */
export * as GoogleFonts from "./google-fonts.ts"
/**
 * Pose articulated 2D drawings with fixed-length links, a target and a limit on how far they bend.
 *
 * @category authoring
 */
export * as Kinematics from "./kinematics.ts"
/**
 * A catalog of how a picture looks, as `Futz` is of what a sound goes through: `Look.grain(h.reads.time)`,
 * `Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()`, …, each a chain of `Scene.Filter`s for
 * a layer's `filters`, so any of them can be copied out and changed, and two put in a row.
 *
 * @category authoring
 */
export * as Look from "./look.ts"
/**
 * The mix and what goes into it: a placement's gain and pan, a number or an `Envelope` moving over
 * time; the filters a sound or a line goes through, `Mix.lowpass(900)` or `Mix.reverb({ tail: "2
 * seconds" })`; the groups it may go through, `Mix.group`; and the changes the timeline makes to a
 * role, a group, a voice or the master while an effect runs or a Scope is open, `Mix.fade`,
 * `Mix.pan` and `Mix.insert`.
 *
 * @category authoring
 */
export * as Mix from "./mix.ts"
/**
 * A point in a film, in flicks, as `DateTime` is a point in real time: `Moment.make("1.6 seconds")`,
 * read as frames, seconds, samples or a timecode.
 *
 * @category authoring
 */
export * as Moment from "./moment.ts"
/**
 * A prepared film to a movie: MP4, MOV, WebM or GIF, through the `Rasterizer` and FFmpeg.
 *
 * @category rendering
 */
export * as Movie from "./render/movie.ts"
/**
 * Measure, cut and edit vector paths. Combine and offset filled regions. Both can be read from SVG
 * path data and drawn with `h.path.source`.
 *
 * @category authoring
 */
export * as Path from "./path.ts"
/**
 * Pixels drawn by code: `Pixels.source`, a pure function from params to pixels that a frame shows
 * with `h.pixels`, and `Pixels.filter`, which processes a layer. Both take JavaScript or SkSL.
 *
 * @category authoring
 */
export * as Pixels from "./pixels.ts"
/**
 * Place points on a grid, along a path or inside a filled area. Each has an identity to key
 * variation by, whether it places a drawing, starts a motion or sets a control point.
 *
 * @category authoring
 */
export * as Points from "./points.ts"
/**
 * The `Rasterizer` service, which draws scene frames to RGBA pixels, and how it fails.
 *
 * @category rendering
 */
export * as Rasterizer from "./render/rasterizer.ts"
/**
 * A component's Model at any frame, rebuilt from timed messages: edits made in a live preview, played
 * back as the frames play.
 *
 * @category authoring
 */
export * as Replay from "./effect-ui/replay.ts"
/**
 * Pose a reusable 2D drawing with named joints, target-driven limbs, and deformable SVG paths.
 *
 * @category authoring
 */
export * as Rig2D from "./rig-2d.ts"
/**
 * The scene IR every frame is made of: groups, shapes, text, pictures and pixels, as plain data
 * that Skia draws.
 *
 * @category authoring
 */
export * as Scene from "./scene.ts"
/**
 * A film's voices and the models that say their lines on this machine: `Speech.Voice`,
 * `Speech.model` and the `Synthesizer` service.
 *
 * @category authoring
 */
export * as Speech from "./speech/speech.ts"
/**
 * Sounds as values a film's timeline plays: synthesized in TypeScript, `Sound.synth` and kinds of
 * them by their args, `Sound.make`, and samples in hand, `Sound.fromSamples`; `Sound.play` and
 * `loop` place them. Ready-made effects are in `Foley`.
 *
 * @category authoring
 */
export * as Sound from "./sound.ts"
/**
 * 3D views with named meshes, materials and lights. Compose the parts under a camera,
 * animate them on the film clock and draw the world with `h.space`.
 *
 * @category authoring
 */
export * as Space from "./space.ts"
/**
 * The beat a film keeps, as a service: `Tempo.layer({ bpm })`, `Tempo.set`, the lengths
 * `Tempo.beats` and `Tempo.bars`, and `Tempo.next` and `Tempo.lines`, which follow its grid.
 *
 * @category authoring
 */
export * as Tempo from "./tempo.ts"
/**
 * Text laid out as a value a view reads: `Text.layout` sets it as a label would and gives its
 * lines and its clusters, with their outlines, for `h.label.layout` to draw or a view to draw its
 * own way; `Text.find` finds a word in it by its text.
 *
 * @category authoring
 */
export * as Text from "./text.ts"
/**
 * Transitions between shots of a film: `Transition.make` defines one as a pure `Video` view from
 * `{ outgoing, incoming, progress }`, and the six classics — `Transition.fade`, `Transition.wipe`,
 * `Transition.slide`, `Transition.iris`, `Transition.slice`, `Transition.zoom` — are built on top
 * of it, so any of them can be copied out and changed.
 *
 * @category authoring
 */
export * as Transition from "./transition.ts"
/**
 * The Effect UI vocabulary: `Video.view`, `Video.component` and their `h.group`, `h.rect`,
 * `h.label`, …, and the moment and fonts they read.
 *
 * @category authoring
 */
export * as Video from "./effect-ui/vocabulary.ts"
/**
 * Renders `Video` components to the scene IR on their own: `VideoUI.prerender`, under values you give,
 * and `VideoUI.mount`, kept mounted for a live preview. A film draws its shots with `Film.make`.
 *
 * @category authoring
 */
export * as VideoUI from "./effect-ui/video-ui.ts"
