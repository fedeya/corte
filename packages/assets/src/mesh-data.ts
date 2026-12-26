import type { Vec as Vec3 } from "@corte/runtime/Vector"
import type { Clip, Skin } from "./meshes.ts"
import type { PrimitiveGeometry, MorphGeometry } from "./mesh-geometry.ts"

// Decoded file data. The renderer accepts this shape directly, alongside
// authored meshes with their own cameras, materials and shaders.
export interface Mesh extends PrimitiveGeometry {
  readonly doubleSided?: boolean
  readonly surfaces?: ReadonlyArray<Surface>
  readonly scene?: ModelScene
}

interface Material {
  readonly unlit?: boolean
  readonly doubleSided?: boolean
  readonly normalScale?: number
  readonly roughness?: number
  readonly metalness?: number
  readonly coat?: { readonly strength: number; readonly roughness?: number }
  readonly anisotropy?: { readonly strength: number; readonly rotation: number }
  readonly iridescence?: { readonly strength: number; readonly ior: number; readonly thickness?: number }
  readonly sheen?: { readonly strength: number; readonly roughness?: number }
  readonly dispersion?: number
  readonly emission?: number
  readonly opacity?: number
  readonly transmission?: number
  readonly ior?: number
  readonly thickness?: number
  readonly volume?: { readonly absorption: { readonly color: string; readonly distance: number } }
}

export interface Surface {
  readonly triangles: number
  readonly name?: string
  readonly material?: Material
  readonly baseColor?: Vec3
  readonly image?: Uint8Array
  readonly glow?: Vec3
  readonly glowMap?: Uint8Array
  readonly coatMap?: Uint8Array
  readonly coatRoughnessMap?: Uint8Array
  readonly anisotropyMap?: Uint8Array
  readonly iridescenceMap?: Uint8Array
  readonly iridescenceThicknessMap?: Uint8Array
  readonly iridescenceThickness?: readonly [number, number]
  readonly sheenColor?: Vec3
  readonly sheenColorMap?: Uint8Array
  readonly sheenRoughnessMap?: Uint8Array
  readonly transmissionMap?: Uint8Array
  readonly thicknessMap?: Uint8Array
  readonly unread?: ReadonlyArray<string>
  readonly alpha?: "opaque" | "blend" | { readonly cutoff: number }
  readonly roughnessMap?: Uint8Array
  readonly metalnessMap?: Uint8Array
  readonly normalMap?: Uint8Array
}

type Projection = { readonly aspect?: number; readonly near: number; readonly far?: number } & (
  | { readonly kind: "perspective"; readonly fov: number }
  | { readonly kind: "orthographic"; readonly height: number }
)

export interface ModelNode {
  readonly name: string
  readonly parent: number
  /** Lens on this node. The node looks down local −Z with +Y up. */
  readonly camera?: Projection
  /** Linear RGB and intensity in lux for a sun, candela for bulbs. Cone half-angles are degrees. */
  readonly light?: { readonly color: Vec3; readonly intensity: number } & (
    | { readonly kind: "directional" }
    | { readonly kind: "point"; readonly range?: number }
    | { readonly kind: "spot"; readonly range?: number; readonly inner: number; readonly outer: number }
  )
  /** Target keys in file order and their weights at rest, taking node defaults before mesh defaults. */
  readonly morphs?: ReadonlyArray<{ readonly name: string; readonly weight: number }>
  readonly translation: Vec3
  /** A quaternion: x, y, z, w. */
  readonly rotation: readonly [number, number, number, number]
  readonly scale: Vec3
}

export interface ModelScene {
  /** Parents precede their children. */
  readonly nodes: ReadonlyArray<ModelNode>
  /** The joints and weights of a skinned model. */
  readonly skin?: Skin
  readonly parts: ReadonlyArray<{
    readonly node: number
    readonly from: number
    readonly to: number
    /** Absent on skinned parts, whose vertices follow the joints instead. */
    readonly local?: PrimitiveGeometry
    /** The target data shared by instances, and the first vertex of this occurrence in the flat mesh. */
    readonly morph?: { readonly geometry: MorphGeometry; readonly firstVertex: number }
  }>
  /** Model to fitted coordinates, a 3 by 4 matrix in row order, applied after posing. */
  readonly fit?: ReadonlyArray<number>
  readonly clips: Readonly<Record<string, Clip>>
}
