// Frames that went through `Scene.decode`, or were built only from frames that did, need no second
// check where a composition hands them on. A WeakSet keeps that off the frames themselves.

const decoded = new WeakSet<object>()

export const mark = <A extends object>(frame: A): A => {
  decoded.add(frame)
  return frame
}

export const has = (frame: object): boolean => decoded.has(frame)
