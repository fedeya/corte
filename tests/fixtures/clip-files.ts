import { glbClips } from "../../packages/assets/src/gltf.ts"
import { type Accessor, Document, type Node, WebIO } from "@gltf-transform/core"
import { Effect } from "effect"

/**
 * A clip file with no mesh, in its own document: "Arm" moves and turns, and "Face" has two morph
 * targets. Its clips use LINEAR, STEP and CUBICSPLINE interpolation.
 */
export const performance = () => {
  const document = new Document()
  const buffer = document.createBuffer()
  const data = (type: "SCALAR" | "VEC3" | "VEC4", values: ReadonlyArray<number>): Accessor =>
    document.createAccessor().setBuffer(buffer).setType(type).setArray(Float32Array.from(values))
  const times = () => data("SCALAR", [0, 1])
  const sampler = (input: Accessor, output: Accessor, interpolation?: "STEP" | "LINEAR" | "CUBICSPLINE") => {
    const made = document.createAnimationSampler().setInput(input).setOutput(output)
    if (interpolation !== undefined) made.setInterpolation(interpolation)
    return made
  }
  const channel = (
    animation: ReturnType<Document["createAnimation"]>,
    node: Node,
    path: "translation" | "rotation" | "weights",
    made: ReturnType<typeof sampler>,
  ) =>
    animation
      .addSampler(made)
      .addChannel(document.createAnimationChannel().setTargetNode(node).setTargetPath(path).setSampler(made))
  const arm = document.createNode("Arm")
  const face = document.createNode("Face")
  document.createScene().addChild(arm).addChild(face)

  const walk = document.createAnimation("Walk")
  channel(walk, arm, "translation", sampler(times(), data("VEC3", [0, 0, 0, 2, 0, 0]), "LINEAR"))
  channel(
    walk,
    arm,
    "rotation",
    sampler(times(), data("VEC4", [0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]), "LINEAR"),
  )
  channel(walk, face, "weights", sampler(times(), data("SCALAR", [0, 1, 1, 0]), "LINEAR"))

  const step = document.createAnimation("Step")
  channel(step, arm, "translation", sampler(times(), data("VEC3", [1, 0, 0, 5, 0, 0]), "STEP"))

  const talk = document.createAnimation("Talk")
  // Two targets at each of two keys, each key an in-tangent, value and out-tangent.
  channel(talk, face, "weights", sampler(times(), data("SCALAR", [0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0]), "CUBICSPLINE"))

  return { document, arm, face }
}

export const bytesOf = (document: Document) => Effect.promise(() => new WebIO().writeBinary(document))
export const readClips = (document: Document) => bytesOf(document).pipe(Effect.flatMap((bytes) => glbClips(bytes)))
