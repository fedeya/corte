import { glb } from "../../packages/assets/src/gltf.ts"
import { Document, type Material, WebIO } from "@gltf-transform/core"
import { ALL_EXTENSIONS, KHRMaterialsUnlit } from "@gltf-transform/extensions"
import { Effect } from "effect"
import { encode } from "../../packages/core/src/assets/png.ts"

type Rgba = readonly [number, number, number, number]

/** A picture eight pixels wide and one high, its left half `left` and its right half `right`. */
export const strip = (left: Rgba, right: Rgba = left) => ({
  width: 8,
  height: 1,
  rgba: Uint8Array.from({ length: 32 }, (_, at) => (at < 16 ? left : right)[at % 4] ?? 0),
})

/** `strip` as a PNG, as a glTF holds a picture. */
export const png = (left: Rgba, right: Rgba = left) => encode(strip(left, right))

/**
 * A model of cards two units across, facing +z, painted by their texture coordinates: a primitive
 * a material `make` makes, and one with none for `null`, on a node mirrored across x when
 * `mirrored`. The `painted` one's vertices are a quarter of white; the `faded` one's are white,
 * whole along the bottom and clear along the top, as `COLOR_0`'s alpha says. Read as Space reads a
 * GLB.
 */
export const model = (
  make: (document: Document) => ReadonlyArray<Material | null>,
  {
    mirrored = false,
    painted,
    faded,
  }: { readonly mirrored?: boolean; readonly painted?: number; readonly faded?: number } = {},
) => {
  const document = new Document()
  const buffer = document.createBuffer()
  const accessor = (
    type: "VEC2" | "VEC3" | "VEC4" | "SCALAR",
    array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const position = accessor("VEC3", new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]))
  const coordinates = accessor("VEC2", new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]))
  const indices = accessor("SCALAR", new Uint16Array([0, 1, 2, 0, 2, 3]))
  const mesh = document.createMesh()
  for (const [index, material] of make(document).entries()) {
    const primitive = document
      .createPrimitive()
      .setAttribute("POSITION", position)
      .setAttribute("TEXCOORD_0", coordinates)
      .setIndices(indices)
      .setMaterial(material)
    if (painted === index) primitive.setAttribute("COLOR_0", accessor("VEC3", new Float32Array(12).fill(0.25)))
    if (faded === index) {
      primitive.setAttribute(
        "COLOR_0",
        accessor("VEC4", new Float32Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0])),
      )
    }
    mesh.addPrimitive(primitive)
  }
  const node = document.createNode().setMesh(mesh)
  if (mirrored) node.setScale([-1, 1, 1])
  document.createScene().addChild(node)
  return Effect.promise(() => new WebIO().registerExtensions(ALL_EXTENSIONS).writeBinary(document)).pipe(
    Effect.flatMap((bytes) => glb(bytes)),
  )
}

export const paint = png([255, 0, 0, 255])
export const rubber = png([0, 0, 255, 255])
export const lights = png([255, 255, 255, 255], [0, 0, 0, 255])
export const lacquer = png([255, 128, 0, 255])

export const display = (document: Document) => [
  document
    .createMaterial("Display")
    .setBaseColorFactor([0, 0, 0, 1])
    .setBaseColorTexture(document.createTexture().setImage(rubber).setMimeType("image/png"))
    .setExtension("KHR_materials_unlit", document.createExtension(KHRMaterialsUnlit).createUnlit()),
]
