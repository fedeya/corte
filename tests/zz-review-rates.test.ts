// Review repro (delete after): what the proposal's unbranded `fps: number` lets through, and whether a
// branded FrameRate is feasible with the installed Effect.
import { Schema } from "effect"
import { Moment, Video } from "corte"

const at = Moment.makeUnsafe("1 second")

// Proposal keeps every rate a plain `number`: these all type-check.
export const sampleAsFrame = Moment.toFrame(at, 48000) // a sample rate where a frame rate goes
export const displayed = Moment.toFrame(at, 29.97) // the label every NLE shows: throws at run time
export const now = Video.makeNow({ frame: 0, durationInFrames: 10, fps: 30 / 1.001 }) // textbook NTSC: rejected at run time

// Alternative: the same check, branded, with the literal kept in the Encoded side.
const isRate = (fps: number) =>
  (Number.isSafeInteger(fps) && fps > 0) || (Number.isSafeInteger(Math.round(fps * 1001)) && Math.round(fps * 1001) / 1001 === fps && fps > 0)
const FrameRate = Schema.Number.check(
  Schema.makeFilter((fps: number) => isRate(fps) || `${fps} isn't a frame rate corte keeps exactly: write 30000 / 1001 for NTSC's 29.97`),
).pipe(Schema.brand("FrameRate"))
type FrameRate = typeof FrameRate.Type
const Format = Schema.Struct({ width: Schema.Int, height: Schema.Int, fps: FrameRate })

const toFrame = (_self: Moment.Moment, _fps: FrameRate): number => 0
const thirty = FrameRate.make(30)
export const ok = toFrame(at, thirty)
// @ts-expect-error a sample rate is no longer a frame rate
export const bad = toFrame(at, 48000)
// The film's format as written stays a literal: it's the Encoded side a film is given.
export const written: typeof Format.Encoded = { width: 1920, height: 1080, fps: 30000 / 1001 }
// @ts-expect-error but the decoded Type no longer takes a bare literal
export const typed: typeof Format.Type = { width: 1920, height: 1080, fps: 30 }
// A branded rate still does arithmetic as a number, for springs and eases.
export const seconds: number = 45 / thirty
export const message = Schema.decodeUnknownExit(Format)({ width: 1, height: 1, fps: 29.97 })
