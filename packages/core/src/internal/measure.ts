// The spans corte opens around the parts of a render that can be slow, by name: any tracer sees
// them, and `corte render` adds them up to say where a frame's time went and what preparing cost.
// A span's `name` attribute says which source, asset or voice it was.

/** Around each frame `Movie.frames` draws; its `frame` attribute is the frame in the composition. */
export const frame = "Movie.frame"

/** What drawing a frame is made of, besides building its scene. */
export const drawing = {
  /** A `Pixels.source` filling its pixels, named by the source. */
  source: "Pixels.draw",
  /** A layer's filter, by name, run on its pixels in TypeScript. */
  filters: "Layer.filters",
  /** A frame of footage, decoded, named by the asset. */
  footage: "Footage.frame",
  /** The frame written as SVG for the rasterizer: layout of text and paths, in TypeScript. */
  svg: "Svg.write",
  /** The rasterizer drawing the SVG, off the main thread. */
  raster: "Rasterizer.draw",
} as const

/** What preparing a composition is made of. */
export const preparing = {
  /** The fonts, read and measured. */
  fonts: "Assets.fonts",
  /** A video, probed and opened for decoding, named by the asset. */
  video: "Assets.video",
  /** A sound, decoded, named by the asset. */
  sound: "Assets.sound",
  /** A `Pixels.source` made ready, named by the source. */
  source: "Assets.source",
  /** A film's timeline, run: its shots, sounds and lines laid out, voices included. */
  timeline: "Film.timeline",
  /** A film's lines, spoken by its voices. */
  voices: "Speech.speak",
  /** A film's footage, laid out against its sound. */
  footage: "Film.footage",
  /** What a film listens to, with `Mix.listen`, mixed and analysed for its pictures. */
  listening: "Film.listening",
  /** A composition's own `prepare`, for one drawn frame by frame. */
  composition: "Composition.prepare",
} as const

/** The attribute that names which source, asset or voice a span was for. */
export const name = "corte.name"
