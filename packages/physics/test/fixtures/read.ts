import { Physics, Video } from "corte-video"
import type { bodies } from "./world.ts"

const now = (frame: number) => Video.makeNow({ age: frame / 30, fps: 30, length: "20 seconds" })

/** Every body's pose on every frame of the twenty seconds, and every contact: what a film can read. */
export const everything = (made: Physics.Simulation<typeof bodies>) =>
  JSON.stringify([
    Array.from({ length: 601 }, (_, frame) => Physics.at(made, now(frame))),
    made.contacts.map(({ at, between, speed }) => [at.flicks, between, speed]),
  ])
