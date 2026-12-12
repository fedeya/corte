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
