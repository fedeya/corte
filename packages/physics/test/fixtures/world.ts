import type { Physics } from "corte-video"

// A tower of crates on a wide floor, and a ball rolled into it: the tests' world, shared with the
// process that simulates it apart.
const crate = { width: 0.6, height: 0.6, depth: 0.6 }

export const bodies = {
  floor: { kind: "fixed", shape: { kind: "box", width: 40, height: 0.2, depth: 40 }, position: [0, -0.1, 0] },
  tower: Array.from({ length: 8 }, (_, i) => ({
    kind: "dynamic" as const,
    shape: { kind: "box" as const, ...crate },
    position: [0.05 * (i % 3), 0.35 + i * 0.75, 0.03 * (i % 2)] as const,
    rotation: [0, i * 23, 4] as const,
    bounce: 0.2,
  })),
  ball: { kind: "dynamic", shape: { kind: "sphere", radius: 0.3 }, position: [-3, 0.6, 0], velocity: [6, 1, 0] },
} satisfies Physics.Bodies

// Frame 500 of a 30 fps film is 16.67 seconds in.
export const world = { length: "20 seconds", bodies } as const
