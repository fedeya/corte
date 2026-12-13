import { glb } from "../../packages/assets/src/gltf.ts"
import { Document, WebIO } from "@gltf-transform/core"
import { Effect } from "effect"

/** A square two units across, facing +z, as a glTF Transform document, its normals given. */
export const square = () => {
  const document = new Document()
  const buffer = document.createBuffer()
  const accessor = (type: "VEC3" | "SCALAR", array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer)
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0])))
    .setAttribute("NORMAL", accessor("VEC3", new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1])))
    .setIndices(accessor("SCALAR", new Uint16Array([0, 1, 2, 0, 2, 3])))
  const node = document.createNode().setMesh(document.createMesh().addPrimitive(primitive))
  document.createScene().addChild(node)
  return { document, node }
}

// The same square on two nodes. An empty parent is the hinge, one unit
// from the lid's centre. No bones, and no material names to tell them apart.
export const hinged = () => {
  const { document, node } = square()
  node.setName("Base").setTranslation([0, -1, 0]).setScale([0.5, 0.25, 1])
  const hinge = document.createNode("Hinge")
  const lid = document.createNode("Lid").setMesh(node.getMesh()).setTranslation([1, 0, 0]).setScale([0.5, 0.25, 1])
  document.getRoot().listScenes()[0]?.addChild(hinge.addChild(lid))
  const buffer = document.getRoot().listBuffers()[0] ?? null
  const sampler = document
    .createAnimationSampler()
    .setInput(
      document
        .createAccessor()
        .setBuffer(buffer)
        .setType("SCALAR")
        .setArray(new Float32Array([0, 1])),
    )
    .setOutput(
      document
        .createAccessor()
        .setBuffer(buffer)
        .setType("VEC4")
        .setArray(new Float32Array([0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2])),
    )
  document
    .createAnimation("Open")
    .addSampler(sampler)
    .addChannel(document.createAnimationChannel().setTargetNode(hinge).setTargetPath("rotation").setSampler(sampler))
  return { document, hinge, lid }
}
export const imported = (document: Document) =>
  Effect.promise(() => new WebIO().writeBinary(document)).pipe(Effect.flatMap((bytes) => glb(bytes)))
