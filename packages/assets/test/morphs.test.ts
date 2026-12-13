import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { panel, read } from "../../../tests/fixtures/morphs.ts"

it.effect("allows an unchanged primitive beside animated geometry and rejects mismatched weights and offsets", () =>
  Effect.gen(function* () {
    const { document, mesh, face, stream, move } = panel()
    const fixed = document.createPrimitive().setAttribute("POSITION", stream("VEC3", [-1, -1, 0, 0, 0, 0, -1, 0, 0]))
    mesh.addPrimitive(fixed)
    const mixed = yield* read(document)
    expect(mixed.scene?.parts[1]?.morph).toBeUndefined()
    face.setWeights([1])
    expect((yield* Effect.flip(read(document))).message).toContain("2 entries")
    face.setWeights([])
    move.setAttribute("POSITION", stream("VEC3", [0, 0, 0]))
    expect((yield* Effect.flip(read(document))).message).toContain("4 offsets")
  }),
)
