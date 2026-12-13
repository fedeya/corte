import { expect, it } from "@effect/vitest"
import { Effect, Result } from "effect"
import { Deform, Video, VideoUI } from "corte-video"
import { services, skia } from "../../../tests/support.ts"

const grid = (stretch: number) =>
  Result.getOrThrow(
    Deform.grid({ columns: 1, rows: 1 }, ({ u, v }) => ({ across: u * stretch, down: v * stretch, depth: 0 })),
  )

it.effect("resolves half-unit stripes at the combined scale of the camera and each enclosing sheet", () =>
  Effect.gen(function* () {
    const { look } = yield* skia()
    const Stripes = Video.view({
      name: "Stripes",
      view: (h) => {
        const ink = h.group(
          ...Array.from({ length: 16 }, (_, x) =>
            h.rect.geometry({ at: { x, y: 0 }, width: 0.5, height: 4 }).style({ fill: "white" }),
          ),
        )
        const sheet = (stretch: number) =>
          h.group.geometry({ width: 16, height: 4 }).deform(grid(stretch)).children(ink)
        const row = (y: number, zoom: number, child: typeof ink) =>
          h.group.style({ translate: { x: 0, y }, transform: { scale: zoom, origin: { x: 0, y: 0 } } }).children(child)
        const pin = Deform.Perspective.make({
          topLeft: { across: 0, down: 0 },
          topRight: { across: 2, down: 0 },
          bottomLeft: { across: 0, down: 2 },
          bottomRight: { across: 2, down: 2 },
        })
        return h.group
          .style({ fill: "black" })
          .children(
            row(0, 4, ink),
            row(16, 4, sheet(1)),
            row(32, 1, sheet(4)),
            row(48, 2, sheet(2)),
            row(64, 2, h.group.geometry({ width: 32, height: 8 }).deform(grid(1)).children(sheet(2))),
            row(80, 2, h.group.geometry({ width: 16, height: 4 }).deform(pin).children(sheet(1))),
          )
      },
    })
    const { scene } = yield* VideoUI.prerender(Stripes, {}, { width: 64, height: 96 })
    const { at } = yield* look(scene)
    for (const y of [8, 24, 40, 56, 72, 88]) {
      for (let x = 0; x < 64; x++) expect(at(x, y), `pixel ${x}, ${y}`).toEqual(x % 4 < 2 ? [255, 255, 255] : [0, 0, 0])
    }
  }).pipe(Effect.provide(services)),
)
