export const orbit = { width: 1280, height: 720, fps: 30, frames: 150, fov: 36 }
export const sky = "#151922"
export const body = "#3BAE99"
export const amber = "#F2AC45"

export const pose = (frame: number) => {
  const progress = frame / (orbit.frames - 1)
  const angle = (progress - 0.5) * 1.2
  return { eye: [5 * Math.sin(angle), 1.4, 5 * Math.cos(angle)] as const, slider: -1.25 + 2.5 * progress }
}
