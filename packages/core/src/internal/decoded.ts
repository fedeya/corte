// Frames that went through `Scene.decode`, or were built only from frames that did, need no second
// check where a composition hands them on. A WeakSet keeps that off the frames themselves.
import type { Frame } from "../scene.ts"

const decoded = new WeakSet<Frame>()

export const mark = <A extends Frame>(frame: A): A => {
  decoded.add(frame)
  return frame
}

export const has = (frame: Frame): boolean => decoded.has(frame)
