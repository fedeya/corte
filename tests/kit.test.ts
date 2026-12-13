import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Film, Foley, Futz, Look, Typography } from "corte-video"
import * as DirectFoley from "corte-video/Foley"
import * as DirectFutz from "corte-video/Futz"
import * as DirectLook from "corte-video/Look"
import * as DirectTypography from "corte-video/Typography"
import station from "../examples/kit/Station.ts"
import { clipsOf } from "./fixtures/mix.ts"
import { services } from "./support.ts"

it("exports the same Kit functions from the package and each module", () => {
  expect(DirectFoley.chime).toBe(Foley.chime)
  expect(DirectFutz.radio).toBe(Futz.radio)
  expect(DirectLook.grain).toBe(Look.grain)
  expect(DirectTypography.Rise).toBe(Typography.Rise)
  expect(DirectTypography.Rearrange).toBe(Typography.Rearrange)
  expect(DirectTypography.ParticleMorph).toBe(Typography.ParticleMorph)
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
