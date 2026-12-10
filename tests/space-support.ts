import { Effect } from "effect"
import { Pixels } from "corte-video"
import { withGpu } from "./support.ts"

/** Import only from GPU suites. Having the shared addon installed also covers CPU-only machines. */
export const spaceReady = Effect.runSync(
  Pixels.Gpu.pipe(
    Effect.flatMap((gpu) => gpu.stage),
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
    Effect.provide(withGpu),
  ),
)
