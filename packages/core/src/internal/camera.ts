import type * as Scene from "../scene.ts"
import type * as Clock from "./clock.ts"

// The builder stays in the view. Only a sample, with no clock or functions, enters the scene.
export const sample = Symbol("corte/Camera/sample")
export type Sample = (now: Clock.Now) => Scene.Framing | string
