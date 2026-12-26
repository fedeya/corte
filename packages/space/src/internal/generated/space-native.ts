// Made by `cargo test` in packages/space/native from its world.rs and layout.rs: change those, not this.
// What corte-space reads of a frame: its settings, as JSON, and its rows of floats.

interface World {
  antialias: boolean
  viewProj: Array<number>
  view: Array<number>
  eye: [number, number, number]
  right: [number, number, number]
  up: [number, number, number]
  forward: [number, number, number]
  /** How view space projects: x scale, y scale, and 1 for perspective. */
  projection: [number, number, number]
  light: Light
  shadow: Shadow | null
  lights: Array<Lamp>
  /** Lit rectangles, each lighting surfaces and a fog that scatters from its face. */
  areaLights: Array<AreaLamp>
  shaders: Array<ShaderCall>
  /**
   * Programs run on the GPU before anything is drawn, in order: each writes columns that later
   * calls, clouds and shaders read. Every view, shadow and reflection of the exposure reads
   * what they wrote.
   */
  computes: Array<ComputeCall>
  /**
   * Simulations read at the exposure's moment, before its computes: each writes the columns of
   * its state that the computes, clouds and shaders read.
   */
  simulations: Array<SimulationCall>
  /** Clouds whose points are packed on the GPU from columns, after the computes. */
  packs: Array<PointPack>
  /** Scalar columns used as volume densities. Validate at the producer, including unseen corners. */
  densities: Array<number>
  /** Indexed meshes extracted once per exposure, shared by every view and pass. */
  isosurfaces: Array<Isosurface>
  /**
   * Copies of things placed on the GPU from columns, after the computes: each instance row
   * that names one is drawn once a copy, from the rows the pack writes.
   */
  copies: Array<CopyPack>
  passes: Array<CameraPass>
  /** Centers of transparent rows in main view order, for sorting secondary views. */
  clearCenters: Array<[number, number, number]>
  sky: Sky | null
  picture: PictureSky | null
  fog: Fog | null
  occlusion: Occlusion | null
  focus: Focus | null
  background: [number, number, number] | null
  bloom: Bloom | null
  outline: Outline | null
  rays: Rays | null
  /** What the groups that reflect what's round them see, in the order their rows name them. */
  captures: Array<Capture>
  /** Texels on a side of each face of each capture: a power of two. */
  captureSize: number
  /** The curve light goes through on its way to the picture: 0 none, 1 AgX, 2 Khronos PBR Neutral. */
  tone: number
  /** Stops the light is brightened by before the curve: 1 doubles it. */
  exposure: number
}

interface Light {
  toward: [number, number, number]
  ambient: number
  sun: [number, number, number]
  sky: [number, number, number]
  ground: [number, number, number]
  /** How much of the sun's light a fog that scatters shows: 1 as much as the fog's own strength. */
  scatter: number
}

interface Shadow {
  viewProj: Array<number>
  texel: number
  radius: number
  size: number
  depth: number
  intensity: number
  bias: number
  normalBias: number
}

interface LampShadow {
  views: Array<Array<number>>
  size: number
  intensity: number
  softness: number | null
  bias: number
  normalBias: number | null
}

interface Lamp {
  spot: boolean
  directional: boolean
  photometric: boolean
  position: [number, number, number]
  direction: [number, number, number]
  color: [number, number, number]
  range: number
  cosOuter: number
  cosInner: number
  shadow: LampShadow | null
  /** How much of its light a fog that scatters shows: 1 as much as the fog's own strength. */
  scatter: number
}

interface AreaLamp {
  shadow: boolean
  /** Its middle, in the world. */
  center: [number, number, number]
  /** Half its width, along its right edge. */
  right: [number, number, number]
  /** Half its height, along its top edge. */
  top: [number, number, number]
  /** The light each point of its face sends: its color times its intensity, linear. */
  color: [number, number, number]
  /** How much of its light a fog that scatters shows: 1 as much as the fog's own strength. */
  scatter: number
}

interface ShaderCall {
  program: number
  attributes: Array<number>
  params: Array<number>
  /** The pictures it samples: its camera reads that aren't masks, then the pictures its grids hold. */
  inputs: Array<number>
  texture: number
  /** What it reads by position, in its program's order. */
  data: Array<DataCall>
}

interface DataCall {
  column: number
  cells: [number, number, number]
  low: [number, number, number]
  high: [number, number, number]
  edge: number
  /** For grids read by index, each grid, as a grid's call; for anything else, none. */
  parts: Array<DataCall>
}

interface ComputeCall {
  program: number
  params: Array<number>
  count: number
  attributes: Array<number>
  outputs: Array<number>
  bounds: Array<Array<number>>
  /** What it reads by position, in its program's order. */
  data: Array<DataCall>
  /** The pictures its grids hold, in order. */
  pictures: Array<number>
}

interface SimulationCall {
  key: string
  program: number
  count: number
  rate: number
  steps: number
  step: number
  toward: number
  params: number
  attributes: Array<number>
  outputs: Array<number>
  bounds: Array<Array<number>>
  /** What it reads by position, in its program's order: columns read once, with its attributes. */
  data: Array<DataCall>
}

interface Isosurface {
  template: number
  column: number
  cells: [number, number, number]
  low: [number, number, number]
  high: [number, number, number]
  centers: boolean
  level: number
  above: boolean
}

interface PointPack {
  /** Where the cloud is in the world, for what a failed check says. */
  label: string
  count: number
  positions: number
  colors: number
  diameters: number
  opacities: number
  into: number
}

interface CopyPack {
  /** Where the batch is in the world, for what a failed check says. */
  label: string
  first: number
  count: number
  rows: number
  outer: Array<number>
  positions: number
  rotations: number
  scales: number
  scaleSize: number
  tints: number
  into: number
  /** The levels of detail among the copies, which each copy chooses for itself, or none. */
  levels: CopyLevels | null
}

interface CopyLevels {
  views: Array<number>
  details: Array<number>
  rows: Array<number>
  entries: Array<number>
}

interface CameraPass {
  name: string
  viewProj: Array<number>
  view: Array<number>
  eye: [number, number, number]
  right: [number, number, number]
  up: [number, number, number]
  forward: [number, number, number]
  projection: [number, number, number]
  clip: [number, number, number, number]
  mirrored: boolean
  planar: boolean
  /**
   * Its bit in an instance's `views`: the rows of a level of detail it didn't choose carry
   * others, and it leaves them out.
   */
  views: number
  exclude: Array<number>
  readers: Array<number>
  outputs: Array<PassOutput>
}

interface PassOutput {
  slot: number
  channel: string
  layer: number
}

interface Sky {
  zenith: [number, number, number]
  horizon: [number, number, number]
  below: [number, number, number]
  sunRadius: number
  glow: number
  /** Drawn where nothing covers; otherwise it only lights things. */
  shown: boolean
}

interface PictureSky {
  /** Which of the stage's skies, in the order they were added. */
  index: number
  /** How bright its light is: 1 as the picture holds it. */
  strength: number
  /** Turns a direction of the world into one of the picture: three rows. */
  turn: Array<number>
  /**
   * The angle a pixel of the frame covers at its middle, in radians: the picture is drawn from
   * the level whose texels are as wide, so it doesn't shimmer when it's drawn smaller.
   */
  pixel: number
  /** How blurred it's drawn, from 0 to 1. */
  blur: number
  shown: boolean
}

interface Fog {
  color: [number, number, number]
  near: number
  far: number
  base: number
  falloff: number
  /**
   * How bright the lamps' and the sun's light shows in it: 0 not at all, 1 as bright as a white
   * wall the light falls on square, where the fog is whole.
   */
  scatter: number
  /** How much more it scatters ahead, along the light, than aside: Henyey and Greenstein's `g`. */
  forward: number
}

interface Occlusion {
  radius: number
  strength: number
}

interface Focus {
  distance: number
  /** In pixels of the picture: the blur of what's infinitely far, and the widest any gets. */
  blur: number
  widest: number
}

interface Bloom {
  strength: number
  threshold: number
  /** In pixels of the picture. */
  radius: number
}

interface Outline {
  color: [number, number, number]
  width: number
  depth: number
  normal: number
}

interface Rays {
  strength: number
  decay: number
  sun: [number, number]
  visible: boolean
}

interface Capture {
  near: number
  center: [number, number, number]
  hides: [number, number]
  reflects: boolean
  bounce: boolean
}

/** Readonly all the way down, so readonly values fit. */
type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T

/** A frame's settings, as corte-space reads them from its JSON. */
export type WorldSettings = Frozen<World>

/** Floats a vertex, and where each part of it starts. */
export const Vertex = {
  floats: 25,
  position: 0,
  normal: 4,
  uv: 7,
  color: 9,
  joints: 13,
  weights: 17,
  tangent: 21,
} as const

/** What an instance's flags say. */
export const LAMP_BYTES = 96 as const

export const InstanceFlags = {
  castsShadow: 1,
  mirrored: 2,
  clear: 4,
  doubleSided: 8,
  transmits: 16,
  volume: 32,
} as const

/** What a thing's optics block says of it, in the w of its last row. */
export const Optics = { shiny: 1, matte: 2, layers: 4, volume: 8 } as const

/** Which of its mesh's layer maps a thing reads, in its layers' flags; and how many layers the maps have. */
export const LayerMaps = {
  anisotropy: 1,
  anisotropyStrength: 2,
  iridescence: 4,
  iridescenceThickness: 8,
  sheenColor: 16,
  sheenRoughness: 32,
  transmission: 64,
  thickness: 128,
  layers: 4,
} as const

/** What a mesh's pictures scale, in an instance's `finish`. */
export const Finish = { roughness: 1, metalness: 2, coat: 4, coatRoughness: 8 } as const

/** Floats an instance. */
export const INSTANCE_FLOATS = 44
export const INSTANCE_HEADER = 8

/** Where each field of an instance starts in its row, in floats: what reads a row back reads by these. */
export const InstanceOffsets = {
  mesh: 0,
  texture: 1,
  flags: 2,
  normalMap: 3,
  shader: 4,
  points: 5,
  copies: 6,
  views: 7,
  modelX: 8,
  modelY: 12,
  modelZ: 16,
  normalX: 20,
  coat: 23,
  normalY: 24,
  coatRoughness: 27,
  normalZ: 28,
  finish: 31,
  color: 32,
  opacity: 35,
  roughness: 36,
  metalness: 37,
  emission: 38,
  toon: 39,
  skin: 40,
  relief: 41,
  optics: 42,
  unlit: 43,
} as const

/** A thing, as corte-space reads it: a row of floats. */
export interface Instance {
  /** Which of the stage's meshes it is. */
  readonly mesh: number
  /** The texture it's painted with, or -1. */
  readonly texture: number
  /** What it does: `CASTS_SHADOW`, `MIRRORED`, `CLEAR` and `DOUBLE_SIDED`. */
  readonly flags: number
  /** The texture that tilts its normals, or -1. */
  readonly normalMap: number
  /** One plus the index of the material program call in this exposure, or zero. */
  readonly shader: number
  /** The exposure's column of points it draws, a run from `skin` on, or -1. */
  readonly points: number
  /**
   * The exposure's copies placed on the GPU it's drawn once for each of (`World::copies`),
   * or -1. Its matrix then places it within a copy, and the pack writes a row a copy.
   */
  readonly copies: number
  /**
   * Which views draw it, a bit each: 1 the camera, then each pass's `views`. 0 for all of
   * them. A level of detail is drawn only by the views that chose it.
   */
  readonly views: number
  /** The rows of the matrix that places it. */
  readonly modelX: readonly [number, number, number, number]
  readonly modelY: readonly [number, number, number, number]
  readonly modelZ: readonly [number, number, number, number]
  /**
   * The rows of the matrix that turns its normals, each with a number of its material's:
   * how much clear coat it has, the coat's roughness, and which of these and of its
   * roughness and metalness its mesh's pictures scale (`FINISH_ROUGHNESS`,
   * `FINISH_METALNESS`, `FINISH_COAT`, `FINISH_COAT_ROUGHNESS`).
   */
  readonly normalX: readonly [number, number, number]
  readonly coat: number
  readonly normalY: readonly [number, number, number]
  readonly coatRoughness: number
  readonly normalZ: readonly [number, number, number]
  readonly finish: number
  /** Its color, in linear light, and opacity. */
  readonly color: readonly [number, number, number]
  readonly opacity: number
  readonly roughness: number
  readonly metalness: number
  /**
   * How much it glows; and its toon bands, 0 for smooth light, under 16, plus 16 times one more
   * than the capture of the group it's part of, or 0, plus 512 when it reflects the sky all
   * the same (scene.wgsl's `capture_of` and `reflecting`).
   */
  readonly emission: number
  readonly toon: number
  /** Where its skin's joints start in the palette, or -1 without a skin. */
  readonly skin: number
  /** How much its normal map tilts its normals: 0 without one. */
  readonly relief: number
  /**
   * Dielectric index, 0 for unspecified, -1 for matte, or -2 minus the palette row of its
   * optics block, which engine/layers.ts writes: what it lets through, and its layers.
   */
  readonly optics: number
  /** Four times the selection layer plus the unlit and ignore-shadows bits. */
  readonly unlit: number
}

/** Writes `instance` into `rows` as the `index`th. */
export const writeInstance = (rows: Float32Array, index: number, instance: Instance): void => {
  const at = index * INSTANCE_FLOATS
  rows[at + 0] = instance.mesh
  rows[at + 1] = instance.texture
  rows[at + 2] = instance.flags
  rows[at + 3] = instance.normalMap
  rows[at + 4] = instance.shader
  rows[at + 5] = instance.points
  rows[at + 6] = instance.copies
  rows[at + 7] = instance.views
  rows.set(instance.modelX, at + 8)
  rows.set(instance.modelY, at + 12)
  rows.set(instance.modelZ, at + 16)
  rows.set(instance.normalX, at + 20)
  rows[at + 23] = instance.coat
  rows.set(instance.normalY, at + 24)
  rows[at + 27] = instance.coatRoughness
  rows.set(instance.normalZ, at + 28)
  rows[at + 31] = instance.finish
  rows.set(instance.color, at + 32)
  rows[at + 35] = instance.opacity
  rows[at + 36] = instance.roughness
  rows[at + 37] = instance.metalness
  rows[at + 38] = instance.emission
  rows[at + 39] = instance.toon
  rows[at + 40] = instance.skin
  rows[at + 41] = instance.relief
  rows[at + 42] = instance.optics
  rows[at + 43] = instance.unlit
}
