import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film } from "corte-video"
import { Foley, Futz, Look, Material, Typography } from "corte-video/kit"
import station from "../examples/kit/Station.ts"
import { clipsOf } from "./fixtures/mix.ts"
import { services } from "./support.ts"

it("exports the recipe catalogs from corte-video/kit", () => {
  expect(Foley.chime).toBeTypeOf("function")
  expect(Futz.radio).toBeTypeOf("function")
  expect(Material.shadowCatcher).toBeTypeOf("function")
  expect(Look.grain).toBeTypeOf("function")
  expect(Typography.Rise).toBeTypeOf("function")
  expect(Typography.Rearrange).toBeTypeOf("function")
  expect(Typography.ParticleMorph).toBeTypeOf("function")
})

it.effect("plays the station jingle through the radio and redraws the same grain after a seek", () =>
  Effect.gen(function* () {
    const film = yield* Film.prepare(station, undefined)
    const [jingle] = clipsOf(film)
    expect(jingle?.name).toContain("corte/chime")
    expect(jingle?.filters.map((filter) => filter._tag)).toEqual(Futz.radio().map((filter) => filter._tag))
    const at = (frame: number) => film.sceneAt(Film.FrameIndex.make(frame))
    const later = yield* at(12)
    expect(later.root.layer?.filters).toHaveLength(1)
    expect((yield* at(0)).root.layer?.filters).not.toEqual(later.root.layer?.filters)
    expect(yield* at(12)).toEqual(later)
  }).pipe(Effect.provide(services)),
)
