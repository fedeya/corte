import { orbit } from "./orbit.ts"

export const inset = { x: 160, y: 30, width: 320, height: 180 }
export const captionBox = { x: 124, y: 320, width: 392, height: 32 }
export const orbitFrame = (footageFrame: number) => (footageFrame / 119) * (orbit.frames - 1)
export const caption = (footageFrame: number) =>
  footageFrame < 15 || footageFrame >= 105 ? undefined : footageFrame < 60 ? "SOURCE AUDIO" : "EDITABLE ORBIT"
