import type * as Scene from "../scene.ts"
import type * as Space from "../space.ts"
import type { BoundShader, SimulationRead } from "./shader.ts"
import type { Models } from "./resources.ts"

export interface SampledClip {
  readonly clip: string
  /** Seconds into the clip after looping or holding. */
  readonly time: number
  /** Requested influence before normalization, subtree layers and explicit edits. */
  readonly weight: number
  /** Root of the affected subtree. Absent for a whole-model mix. */
  readonly root?: string
  /** Tracks in scope, including those at weight zero or overridden later. */
  readonly matchedTracks: number
}

export type Lamp = NonNullable<Space.ModelNode["light"]> & {
  readonly at: string
  readonly name: string
  readonly position: Space.Vec3
  readonly direction: Space.Vec3
}

export interface Count {
  readonly copies: number
  readonly variants?: ReadonlyArray<{ readonly name: string; readonly copies: number }>
  /**
   * Where each column comes from when the GPU places a batch's copies from columns: `Gust.position`
   * for a compute run's output, `array` for numbers the film gave; and the box their positions
   * stay within, in the batch's axes. Absent for copies placed by rows.
   */
  readonly placed?: {
    readonly position: string
    readonly rotation?: string
    readonly scale?: string
    readonly tint?: string
    readonly low: Space.Vec3
    readonly high: Space.Vec3
  }
}
export type ShapeSummary = { readonly wall?: Space.Wall; readonly at: string; readonly copies: number } & (
  | {
      readonly kind: "isosurface"
      readonly cells: Space.Vec3
      readonly low: Space.Vec3
      readonly high: Space.Vec3
      readonly samples: "corners" | "centers"
      readonly level: number
      readonly inside: "above" | "below"
      readonly source: string
      readonly bytes: number
    }
  | { readonly kind: "ribbon"; readonly points: number }
  | {
      readonly kind: "points"
      readonly shape: "circle" | "square"
      /** Points in one copy of the cloud. */
      readonly count: number
      /** Its narrowest and widest point, in the cloud's own units, before its placement's scale. */
      readonly diameter: readonly [number, number]
      /** Whether its points have colors of their own, and whether any fades below whole. */
      readonly colored: boolean
      readonly faded: boolean
      /** The box of its points' centers in the cloud's own units, before size and placement. */
      readonly low: Space.Vec3
      readonly high: Space.Vec3
      /** Bytes of its buffer a frame binds: 32 a point, sent to the GPU only where they changed. */
      readonly bytes: number
      /**
       * Where each of its columns comes from when the GPU packs its points: `Swirl.position` for
       * a compute run's output, `array` for numbers the film gave. Absent for a cloud of arrays.
       */
      readonly packed?: { readonly [Lane in "positions" | "colors" | "diameters" | "opacities"]?: string }
    }
  | {
      readonly kind: "sprite"
      readonly shape: "circle" | "rectangle"
      /** Added sprite width in scene units at center depth, before clipping. Omitted pass means the main view. */
      readonly travel?: ReadonlyArray<{
        readonly pass?: string
        readonly count: number
        readonly min: number
        readonly max: number
      }>
    }
  | { readonly kind: "text"; readonly text: string; readonly font: string }
  | {
      /** A mesh `h.union`, `h.subtract` or `h.intersect` made: the faces one of its operands brought. */
      readonly kind: "piece"
      readonly operation: "union" | "subtract" | "intersect"
      /** Its operand, counted from 0 among the boolean's leaves, as `of` counts them. */
      readonly operand: number
      readonly of: number
      /** How the film wrote the operand: `h.box`, `h.loft with a wall`, `h.mesh`. */
      readonly label: string
      /** Its faces in the result: 0 when the operand changed nothing, as a cutter that misses. */
      readonly triangles: number
    }
  | { readonly kind: Exclude<Space.Shape["kind"], "ribbon" | "sprite" | "text" | "points" | "isosurface"> }
)

/**
 * A compute run a world's clouds and shaders read in its first shutter sample: its program, how
 * many elements, the values it was given, the columns it reads (`array` with the bytes it
 * uploads when they change, or another run's output) and the outputs it writes on the GPU, each
 * with its size, its bytes and the bounds it promises.
 */
export interface ComputeSummary {
  readonly program: string
  readonly count: number
  readonly params: (typeof BoundShader.Type)["params"]
  /** Each input list's entry count and source, an array or a computed column. */
  readonly lists?: ReadonlyArray<{ readonly name: string; readonly count: number; readonly from: string }>
  readonly attributes: ReadonlyArray<{ readonly name: string; readonly from: string; readonly bytes: number }>
  readonly outputs: ReadonlyArray<{
    readonly name: string
    readonly size: number
    readonly bytes: number
    readonly bounds?: { readonly low: ReadonlyArray<number>; readonly high: ReadonlyArray<number> }
  }>
  /**
   * For a simulation's state: its steps a second, its last step, the step read and how far toward
   * the next, and the bytes of one state on the GPU (`params` are then its first step's).
   */
  readonly simulation?: {
    readonly rate: number
    readonly steps: number
    readonly step: number
    readonly toward: number
    readonly stateBytes: number
    /** Calls in execution order, their zero-based dependencies and peak intermediate storage per step. */
    readonly graph?: NonNullable<SimulationRead["graph"]>
    /** Each signed grid in local coordinates and its three rows of four local-to-world numbers at this step. */
    readonly distanceFields?: NonNullable<SimulationRead["distanceFields"]>
  }
}

/**
 * A drawing a world's surfaces are painted with: its input's name, its size, what it paints,
 * the surfaces' color (`texture`), relief (`normalMap`) or raw shader channels (`data`), how its pixels are scaled and
 * where it shows.
 */
export interface DrawingSummary {
  readonly name: string
  readonly width: number
  readonly height: number
  readonly as: "texture" | "normalMap" | "data"
  readonly sampling: "smooth" | "pixelated"
  /** The things it paints, and a model's named surface as `things[0].materials.Glass`. */
  readonly on: ReadonlyArray<string>
}

export interface AnimationSummary extends SampledClip {
  readonly at: string
  readonly copies: number
}

export interface PassSummary {
  readonly name: string
  readonly outputs: ReadonlyArray<string>
  readonly readers: ReadonlyArray<string>
  readonly excluded: ReadonlyArray<string>
  readonly mirrored: boolean
  readonly eye: Space.Vec3
  readonly forward: Space.Vec3
}
export type ShaderSummary = Omit<typeof BoundShader.Type, "attributes"> & {
  readonly attributes?: ReadonlyArray<
    {
      readonly name: string
      readonly step: "vertex" | "instance"
      readonly size: number
      readonly count: number
      /** Bytes the frame uploads for it: 0 for an output computed on the GPU. */
      readonly bytes: number
    } & (
      | { readonly first: ReadonlyArray<number>; readonly computed?: never }
      /** The compute output it reads, as `Swirl.position`. */
      | { readonly computed: string; readonly first?: never }
    )
  >
  readonly layer?: string
  readonly at: string
  readonly copies: number
  readonly surface?: string
}
/**
 * A part placed by an `anchor`, a `slide` or a `hinge`: a thing, a group, a row of a batch, or a
 * node of a model, `at.nodes.Barrel`. Where its anchor lands in the world in its first copy, its
 * origin when it has none, how far its slide ran and its hinge turned: `asked` when a stop held it
 * short, and the stop it rests on.
 */
export interface AnchorSummary {
  readonly at: string
  readonly copies: number
  readonly anchor: Space.Vec3
  readonly slide?: { readonly travel: number; readonly asked?: number; readonly stop?: "min" | "max" }
  readonly hinge?: { readonly angle: number; readonly asked?: number; readonly stop?: "min" | "max" }
}
interface DetailCommon {
  readonly at: string
  readonly copies: number
  readonly levels: ReadonlyArray<{ readonly pictureHeight?: number }>
}

/**
 * A part with levels of detail, `h.detail`, and what each view drew of it: the camera, and each
 * pass by its name. `levels` holds each level's `pictureHeight`, finest first. Of each view, how
 * many copies drew each level, how many drew none, and the least and the most its picture was
 * tall where they stood, in their own units, as the choice measured it.
 *
 * `"counted"` counts copy by copy, for copies placed by rows or from arrays the film holds.
 * `"within bounds"` is for copies the GPU places from a `Space.compute` run or a simulation, which
 * no inspection reads: each copy chooses there, and each view says which levels the copies may
 * draw and how tall its picture may be where they stand, within the bounds the run declares.
 */
export type DetailSummary =
  | (DetailCommon & {
      readonly chosen: "counted"
      readonly views: ReadonlyArray<{
        /** The pass that chose, by name; none for the camera. */
        readonly pass?: string
        readonly drawn: ReadonlyArray<number>
        readonly none: number
        /** Left out when no copy has a picture of finite height: one flattened to no size. */
        readonly pictureHeight?: { readonly least: number; readonly most: number }
      }>
    })
  | (DetailCommon & {
      readonly chosen: "within bounds"
      readonly views: ReadonlyArray<{
        /** The pass that chose, by name; none for the camera. */
        readonly pass?: string
        /** The levels a copy within the bounds may draw, finest first. */
        readonly possible: ReadonlyArray<number>
        /** Whether a copy within the bounds may draw none, past the last level's height. */
        readonly none: boolean
        /** `most` is left out when a copy's scale may come near 0, which makes its picture as tall as can be. */
        readonly pictureHeight?: { readonly least: number; readonly most?: number }
      }>
    })

export interface MorphSummary {
  readonly at: string
  readonly copies: number
  readonly name: string
  readonly visible: boolean
  readonly targets: ReadonlyArray<{ readonly name: string; readonly weight: number }>
}

export interface SpatialContents {
  /** Spatial batches in the first shutter sample. Copies include all enclosing repetitions, before fading or clipping. */
  readonly spatialBatches?: ReadonlyArray<Count & { readonly at: string }>
  /** Procedural shapes and solid text in the first spatial sample, before clipping. */
  readonly shapes?: ReadonlyArray<ShapeSummary>
  /**
   * The drawings used by surfaces and camera effects in the first spatial sample, each with the
   * things it shows on. What each draws follows as `r.3:0.1`, the first texture's second node.
   */
  readonly drawings?: ReadonlyArray<DrawingSummary>
  /** Clips in the first shutter sample, with their sampled times, requested weights and matching track counts. */
  readonly animations?: ReadonlyArray<AnimationSummary>
  /** Parts placed by an anchor, a slide or a hinge in the first shutter sample, and where each anchor lands. */
  readonly anchors?: ReadonlyArray<AnchorSummary>
  /** Parts with levels of detail in the first shutter sample, and the level each view drew of each copy. */
  readonly details?: ReadonlyArray<DetailSummary>
  /** Imported nodes and their effective morph weights in the first shutter sample of a prepared film. */
  readonly morphs?: ReadonlyArray<MorphSummary>
  /** Optical settings before per-copy fades and texture coverage, in visible material runs. */
  readonly optics?: ReadonlyArray<{
    readonly at: string
    readonly surface?: string
    readonly copies: number
    readonly opacity: number
    readonly transmission: number
    /**
     * `transmission` once a uniform metal has blocked its share, or `"per pixel"` where a picture or
     * a shader changes it across the surface. Worked out from the material: no pixel is measured.
     */
    readonly effectiveTransmission: number | "per pixel"
    /**
     * What changes its `transmission` across the surface, where it's `"per pixel"`: the pictures
     * that scale it and a shader that may. `transmission` is still the number the material says.
     */
    readonly transmissionVariesBy?: ReadonlyArray<"transmissionMap" | "metalnessMap" | "shader">
    readonly ior: number
    readonly thickness: number
    /** 20 over its Abbe number, as its material says it. */
    readonly dispersion: number
    /**
     * What splits the view through it: none without transmission, and a thickness or a volume to
     * bend through.
     */
    readonly effectiveDispersion: number
    /**
     * What fills it, as its material says it, each field resolved to what's drawn, and as
     * `coefficients`: how much red, green and blue linear light it takes, or turns aside, a unit
     * of the world, of what's there. A scattering's are its `tint` over its strongest channel and
     * its `distance`. All 0 where it does nothing, as an absorption of white. A part is `false`
     * where its material turns it off, and left out where nothing says it.
     */
    readonly volume?: {
      readonly absorption?:
        | {
            readonly color: string
            readonly distance: number
            readonly coefficients: readonly [number, number, number]
          }
        | false
      readonly scattering?:
        | {
            readonly tint: string
            readonly distance: number
            readonly forward: number
            readonly coefficients: readonly [number, number, number]
          }
        | false
      /**
       * A free grid in object coordinates or a contained grid before clipping to its mesh. `low` and `high` are in the indicated frame.
       * A part belongs to a combination or boolean, a node to a rigid glTF primitive. `toObject` maps
       * those coordinates into the object before its placement or any copies. Three rows
       * of four numbers multiply [x, y, z, 1]. This does not measure which cells are visible.
       */
      readonly density?: {
        readonly toObject: ReadonlyArray<number>
        readonly source: string
        readonly cells: Space.Vec3
        readonly low: Space.Vec3
        readonly high: Space.Vec3
      } & (
        | { readonly boundary: "grid"; readonly frame: "object" }
        | { readonly boundary: "mesh"; readonly frame: "object" | "part" }
        | { readonly boundary: "mesh"; readonly frame: "node"; readonly node: string }
      )
    }
    /**
     * Whether its material lets light through to its volume: none without transmission. Where that's
     * `"per pixel"`, true though a picture may let none through in places.
     */
    readonly effectiveVolume?: boolean
    readonly roughness: number
    readonly metalness: number
    readonly matte: boolean
    readonly unlit: boolean
  }>
  /**
   * Layered materials in visible material runs at the first shutter sample, as each surface
   * resolves them under its thing's material: how far its highlights stretch and which way they're
   * laid (`"tangent"`, `"map"`, or `"none"` where its mesh has no texture coordinates and they stay
   * round), its thin film, its sheen, which of its surface's maps it reads, by their names on
   * `Space.Surface`, and the layers it says that aren't drawn, and why.
   */
  readonly layers?: ReadonlyArray<{
    readonly at: string
    readonly surface?: string
    readonly copies: number
    readonly anisotropy?: {
      readonly strength: number
      readonly rotation: number
      readonly along: "tangent" | "map" | "none"
    }
    readonly iridescence?: {
      readonly strength: number
      readonly ior: number
      /** In nanometres: the film's, or the thinnest and thickest its thickness map spans. */
      readonly thickness: number | readonly [number, number]
    }
    /** Its color as `#RRGGBB`, the surface's own where the material says none. */
    readonly sheen?: { readonly color: string; readonly strength: number; readonly roughness: number }
    readonly maps?: ReadonlyArray<
      | "anisotropyMap"
      | "iridescenceMap"
      | "iridescenceThicknessMap"
      | "sheenColorMap"
      | "sheenRoughnessMap"
      | "transmissionMap"
      | "thicknessMap"
    >
    /** Layers its material says that aren't drawn: a matte surface has no glints, an unlit one no light. */
    readonly ignored?: ReadonlyArray<{
      readonly layer: "anisotropy" | "iridescence" | "sheen"
      readonly because: "matte" | "unlit"
    }>
  }>
  /** What the files of visible surfaces said that Space doesn't draw, by surface (`Space.Surface.unread`). */
  readonly unread?: ReadonlyArray<{
    readonly at: string
    readonly surface?: string
    readonly notes: ReadonlyArray<string>
  }>
  /** Effective GPU material and ordered post calls at the first shutter sample, with texture keys and parameter values. */
  readonly shaders?: ReadonlyArray<ShaderSummary>
  /** Compute runs at the first shutter sample, each once, a run before the runs that read it. */
  readonly computes?: ReadonlyArray<ComputeSummary>
  /** Camera passes in dependency order for the first sample, with the outputs their readers request. */
  readonly passes?: ReadonlyArray<PassSummary>
  /**
   * Local lighting choices, planar reflections and effective flat mirror receivers at the first shutter sample.
   * A group capture omits its own things. A mirror reports the visible copies of its surface.
   */
  readonly reflections?: ReadonlyArray<
    { readonly at: string; readonly copies: number; readonly things: number } & (
      | { readonly reflects: "sky" | "surroundings" | "planar" }
      | {
          readonly reflects: "mirror"
          readonly strength: number
          readonly roughness: number
          readonly blur: number
          readonly excluded: ReadonlyArray<string>
        }
    )
  >
  /**
   * Where the light from all round comes from, for the groups, things and named surfaces that say
   * it at the first shutter sample: what's round them, seen from the middle of their things, which
   * they leave out, or the sky alone inside one that's lit by what's round it.
   */
  readonly ambient?: ReadonlyArray<{
    readonly at: string
    readonly from: "sky" | "surroundings"
    readonly copies: number
    readonly things: number
  }>
  /** Active imported lens in world coordinates at the first shutter sample. */
  readonly importedCamera?: Space.Camera & { readonly name: string }
  /** Imported lamps in world coordinates, after node visibility and instance modulation. */
  readonly importedLights?: ReadonlyArray<Lamp>
  /** Effective choices per surface at the first shutter sample. Copies with different casting values report "material". */
  readonly shadowSurfaces?: ReadonlyArray<{
    readonly at: string
    readonly cast: boolean | "material"
    readonly receive: boolean
  }>
  /**
   * Lights in world order at the first shutter sample. `shadowed` says whether Space tests for
   * objects blocking the light. It doesn't say whether a particular pixel lies in shadow.
   * A rectangle light gives its size, face direction (`facing`) and height direction (`up`) in
   * world coordinates. Its `intensity` assumes a clear path from the entire panel to its target.
   */
  readonly lights?: ReadonlyArray<LampLight | RectangleLight>
  /**
   * When the fog scatters light, how much and how far ahead, and each light it shows: the sun,
   * the lamps and imported lamps in world order, with its share and whether what's in its way
   * shadows the fog. A lamp without a shadow lights the fog through things.
   */
  readonly scattering?: {
    readonly strength: number
    readonly forward: number
    readonly lights: NonNullable<SpatialContents["lights"]>
  }
  /** Invalid clip, node, camera, light or morph references when inspecting a prepared film. */
  readonly poseIssues?: ReadonlyArray<Space.InvalidPartError>
}

/** The sun, a point light, a spot or an imported lamp, as a world's inspection lists it. */
export interface LampLight {
  readonly kind: "sun" | "point" | "spot" | "imported"
  readonly position?: Space.Vec3
  readonly scatter: number
  readonly shadowed: boolean
  readonly shadow?: {
    readonly resolution: number | "auto"
    readonly softness: number | "auto"
    readonly intensity: number
    readonly bias: number
    readonly normalBias: number | "auto"
  }
}

/** A rectangle light, as a world's inspection lists it, in world units and directions. */
export interface RectangleLight {
  readonly kind: "rectArea"
  readonly position: Space.Vec3
  readonly width: number
  readonly height: number
  readonly facing: Space.Vec3
  readonly up: Space.Vec3
  readonly color: string
  /** Brightness at the target with the whole panel in view. */
  readonly intensity: number
  readonly scatter: number
  /** Whether Space checks for blockers at the first shutter sample. A pixel may still see the whole panel. */
  readonly shadowed: boolean
  readonly shadow?: never
}

// The prepared film supplies its models at inspection time. The drawings are
// the decoded inputs of this particular pixels node, including after nesting.
// `aspect` is the width over the height of the picture the world is drawn at, when known.
export type InspectWorld = (
  inputs: Scene.Pixels["inputs"],
  models: Models | undefined,
  aspect?: number,
) => SpatialContents
