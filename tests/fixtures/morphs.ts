import { glb } from "../../packages/assets/src/gltf.ts"
import { Document, WebIO } from "@gltf-transform/core"
import { Effect } from "effect"

// Two independently animated directions. The mesh is a square one unit across.
export const panel = () => {
  const document = new Document()
  const buffer = document.createBuffer()
  const stream = (type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", data: ReadonlyArray<number>) =>
    document.createAccessor().setBuffer(buffer).setType(type).setArray(Float32Array.from(data))
  const repeated = (...value: Array<number>) => Array.from({ length: 4 }, () => value).flat()
  const move = document.createPrimitiveTarget("Move").setAttribute("POSITION", stream("VEC3", repeated(1, 0, 0)))
  const lift = document.createPrimitiveTarget("Lift").setAttribute("POSITION", stream("VEC3", repeated(0, 1, 0)))
  const primitive = document
    .createPrimitive()
    .setAttribute("POSITION", stream("VEC3", [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]))
    .setAttribute("NORMAL", stream("VEC3", repeated(0, 0, 1)))
    .setIndices(
      document
        .createAccessor()
        .setBuffer(buffer)
        .setType("SCALAR")
        .setArray(new Uint16Array([0, 1, 2, 0, 2, 3])),
    )
    .addTarget(move)
    .addTarget(lift)
  const mesh = document.createMesh("Panel").addPrimitive(primitive).setWeights([0.25, 0])
  const face = document.createNode("Face").setMesh(mesh).setWeights([0, 0.5])
  const scene = document.createScene().addChild(face)
  const sampler = document
    .createAnimationSampler()
    .setInput(stream("SCALAR", [0, 1]))
    .setOutput(stream("SCALAR", [0, 1, 1, 0]))
  const clip = document
    .createAnimation("Wave")
    .addSampler(sampler)
    .addChannel(document.createAnimationChannel().setTargetNode(face).setTargetPath("weights").setSampler(sampler))
  const skin = () => {
    const joint = document.createNode("Joint")
    scene.addChild(joint)
    face.setSkin(document.createSkin().addJoint(joint))
    primitive
      .setAttribute(
        "JOINTS_0",
        document.createAccessor().setBuffer(buffer).setType("VEC4").setArray(new Uint8Array(16)),
      )
      .setAttribute("WEIGHTS_0", stream("VEC4", repeated(1, 0, 0, 0)))
    return joint
  }
  return { document, mesh, face, scene, clip, sampler, primitive, move, lift, stream, repeated, skin }
}
export const bytesOf = (document: Document) => Effect.promise(() => new WebIO().writeBinary(document))
export const read = (document: Document) => bytesOf(document).pipe(Effect.flatMap((bytes) => glb(bytes)))
