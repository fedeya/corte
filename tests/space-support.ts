import type { Space } from "corte-video"
import { Effect } from "effect"
import { probe } from "../packages/core/src/internal/gpu.ts"
import { services } from "./support.ts"

/** Import only from GPU suites. Having the shared addon installed also covers CPU-only machines. */
export const spaceReady = Effect.runSync(
  probe.pipe(
    Effect.as(true),
    Effect.catchIf(
      ({ reason }) =>
        reason._tag === "GpuNotInstalledError" ||
        (reason._tag === "GpuCallError" &&
          reason.operation === "start" &&
          reason.cause instanceof Error &&
          reason.cause.message.startsWith("No GPU to draw 3D on")),
      () => Effect.succeed(false),
    ),
    Effect.provide(services),
  ),
)

/** Explicit fixture worlds for low-level GPU tests. */
export const shutter = <Names extends string = string, Panoramas extends string = never>(
  { samples = 8, open = 0.5 }: { readonly samples?: number; readonly open?: number },
  world: (offset: number) => Space.World<Names, Panoramas>,
): Space.Exposures<Names, Panoramas> => {
  const count = Math.max(1, Math.round(samples))
  const at = (index: number) => world(open * ((index + 0.5) / count - 0.5))
  return { exposures: [at(0), ...Array.from({ length: count - 1 }, (_, index) => at(index + 1))] }
}
