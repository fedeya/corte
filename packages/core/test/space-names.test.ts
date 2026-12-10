import { expectTypeOf, it } from "@effect/vitest"
import { Space } from "corte-video"

// A 3D source's meshes are named by its own keys: a world that names another doesn't compile.

const Farm = Space.source("Farm", { meshes: { cow: Space.box(), floor: Space.box() } })
const camera: Space.Camera = { position: [0, 2, 6], projection: { kind: "perspective", fov: 35 } }

it("takes worlds of its own meshes only", () => {
  expectTypeOf<Space.MeshName<typeof Farm>>().toEqualTypeOf<"cow" | "floor">()
  Farm.with({ camera, things: [{ mesh: "cow", color: "#FFFFFF" }, { things: [{ mesh: "floor", color: "#808080" }] }] })
  // @ts-expect-error: "horse" isn't one of Farm's meshes.
  Farm.with({ camera, things: [{ mesh: "horse", color: "#FFFFFF" }] })
  // A thing built apart names the source's meshes in its type.
  const cow: Space.Thing<Space.MeshName<typeof Farm>> = { mesh: "cow", color: "#FFFFFF" }
  Farm.with(Space.shutter({ samples: 2 }, () => ({ camera, things: [cow] })))
  // A thing of any mesh, the default, isn't one Farm takes.
  const loose: Space.Thing = { mesh: "cow", color: "#FFFFFF" }
  // @ts-expect-error: a string isn't one of Farm's meshes.
  Farm.with({ camera, things: [loose] })
})
