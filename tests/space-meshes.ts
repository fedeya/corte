import { Space } from "corte-video"

// The same solids go through the mesh checks and the GPU.
export const meshes = {
  cube: Space.box(),
  ball: Space.sphere({ radius: 0.5 }),
  pawn: Space.lathe({
    profile: [
      [0, 0],
      [0.4, 0],
      [0.4, 0.1],
      [0.2, 0.3],
      [0.15, 0.7],
      [0.25, 0.85],
      [0, 1.05],
    ],
  }),
  can: Space.cylinder(),
  arrow: Space.extrude({
    shape: [
      [0, 0],
      [1, 0],
      [1, -0.3],
      [1.6, 0.25],
      [1, 0.8],
      [1, 0.5],
      [0, 0.5],
    ],
    depth: 0.2,
  }),
}
