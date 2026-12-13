import { gltf } from "../src/gltf.ts"
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { lamp, rig } from "../../../tests/fixtures/gltf-rig.ts"

it.effect("rejects invalid attachments, clipping planes and cone angles at import", () =>
  Effect.gen(function* () {
    for (const [bad, issue] of [
      [{ ...rig, nodes: [{ camera: 4 }] }, "missing camera 4"],
      [
        {
          ...rig,
          animations: [
            {
              channels: [
                {
                  target: {
                    path: "pointer",
                    extensions: { KHR_animation_pointer: { pointer: "/cameras/0/perspective/yfov" } },
                  },
                },
              ],
            },
          ],
        },
        "KHR_animation_pointer",
      ],
      [{ ...rig, nodes: [{ extensions: lamp(4) }] }, "missing light 4"],
      [{ ...rig, cameras: [{ type: "perspective", perspective: { yfov: 1, znear: 2, zfar: 1 } }] }, "zfar"],
      [
        { ...rig, extensions: { KHR_lights_punctual: { lights: [{ type: "spot", spot: { innerConeAngle: 1 } }] } } },
        "inner cone",
      ],
    ] as const) {
      const failure = yield* Effect.flip(gltf(JSON.stringify(bad)))
      expect(failure.message).toContain(issue)
    }
  }),
)
