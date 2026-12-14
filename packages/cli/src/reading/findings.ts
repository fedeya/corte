import * as Measure from "../measure.ts"
import type { KeptHere } from "@corte/core/internal/source-pool"
import { quoted } from "../terminal/report.ts"
import * as Screen from "../terminal/screen.ts"

// What a render's measures say to do: where it's held back, and the command that tries the fix or
// looks closer. Each finding is drawn from the numbers the report already gives, so an agent can
// check it, and says what it can't tell apart.

/** Something a render's measures show, with the command to run next when there's one. */
export interface Finding {
  readonly code: "source_on_main_thread" | "one_thread" | "slow_frame" | "memory_grows" | "preparing"
  readonly message: string
  readonly next?: string
}

/** What a render measured, as the findings read it. */
export interface Facts {
  /** The render again, as it was typed, in `processesFor(cores)` processes. */
  readonly again: string
  /**
   * `corte frame` for the film the render drew, before where: its file, and the input and
   * nest it was given, `corte frame Film.ts --input props.json`.
   */
  readonly frame: ReadonlyArray<string>
  readonly processes: number
  /** Whether the render could go in processes: a GIF can't, its palette coming from every frame. */
  readonly splits: boolean
  readonly cores: number
  readonly milliseconds: number
  readonly prepareMs: number
  readonly prepareParts: ReadonlyArray<Measure.Part>
  readonly breakdown: Screen.Breakdown
  readonly render: Pick<Screen.Render, "lanes" | "shots" | "spent">
  /** The slowest shot's slowest frame, measured alone once the render was done. */
  readonly alone?: { readonly frame: number; readonly shot: string; readonly took: Measure.Alone } | undefined
  /** The sources slow enough for the render's threads that a thread couldn't draw, by name, with why. */
  readonly onMainThread?: ReadonlyMap<string, KeptHere> | undefined
}

// A share of the drawing small enough not to say anything about.
const minor = 0.2

const named = (part: Measure.Part) => `${part.kind}${part.name === undefined ? "" : ` ${part.name}`}`
const percent = (share: number) => `${Math.round(share * 100)}%`

/** How fast memory grew over the second half of each process's frames, and by how much. */
const growth = (render: Facts["render"]) =>
  render.lanes.map((lane) => {
    const from = lane.from + Math.floor((lane.to - lane.from) / 2)
    const points: Array<readonly [number, number]> = []
    for (let index = from; index < lane.to; index++) {
      const rss = render.spent.rssMiB[index] ?? -1
      if (rss >= 0) points.push([index, rss])
    }
    if (points.length < 8) return { perFrame: 0, total: 0, from, to: lane.to }
    // The least-squares slope of memory against frames.
    const n = points.length
    const meanX = points.reduce((sum, [x]) => sum + x, 0) / n
    const meanY = points.reduce((sum, [, y]) => sum + y, 0) / n
    const across = points.reduce((sum, [x, y]) => sum + (x - meanX) * (y - meanY), 0)
    const spread = points.reduce((sum, [x]) => sum + (x - meanX) ** 2, 0)
    const perFrame = spread === 0 ? 0 : across / spread
    return { perFrame, total: perFrame * n, from, to: lane.to }
  })

/**
 * The shot that held the render back: the slowest, among those that took a share of the drawing
 * worth a word.
 */
export const slowestShot = (breakdown: Screen.Breakdown) => {
  const drawing = breakdown.shots.reduce((sum, shot) => sum + shot.waitMs, 0)
  return breakdown.shots
    .filter((shot) => shot.frames > 0 && drawing > 0 && shot.waitMs / drawing >= minor)
    .sort((a, b) => a.frames / a.waitMs - b.frames / b.waitMs)[0]
}

/**
 * The frame of the slowest shot to measure alone, its slowest or its first, and what building and
 * drawing it took in the render: what measuring it again would cost each run, about.
 */
export const frameToMeasure = (breakdown: Screen.Breakdown) => {
  const shot = slowestShot(breakdown)
  if (shot === undefined) return undefined
  const slow = breakdown.slowest.find((each) => each.shot === shot.name)
  return slow === undefined
    ? { shot, frame: shot.startFrame, ms: (shot.sceneMs + shot.rasterMs) / Math.max(1, shot.frames) }
    : { shot, frame: slow.frame, ms: slow.sceneMs + slow.rasterMs }
}

/** How many processes to suggest a render on `cores` cores: half of them, from two to eight. */
export const processesFor = (cores: number) => Math.min(8, Math.max(2, Math.floor(cores / 2)))

/** What a render's measures show, the most telling first. */
export const findings = (facts: Facts): ReadonlyArray<Finding> => {
  const { shots } = facts.breakdown
  const drawing = shots.reduce((sum, shot) => sum + shot.waitMs, 0)
  const found: Array<Finding> = []
  const processes = processesFor(facts.cores)

  // A source slow enough to draw on threads that drew on the render's main thread: what to change
  // is in why. No command tries a fix: the fix is in the film.
  for (const [source, { reason, message }] of facts.onMainThread ?? []) {
    found.push({
      code: "source_on_main_thread",
      message: `The source ${source} was slow enough to draw on the render's threads, but drew on its main thread (${reason}): ${message}`,
    })
  }

  // A shot whose frames keep about one core busy waits on one thread, or on the GPU.
  if (facts.processes === 1 && facts.splits && facts.cores >= 4 && drawing > 0) {
    for (const shot of shots) {
      const busy = shot.waitMs > 0 ? shot.cpuMs / shot.waitMs : 0
      if (shot.frames === 0 || shot.waitMs / drawing < minor || busy >= 1.5) continue
      const [top] = facts.alone?.shot === shot.name ? facts.alone.took.parts : []
      found.push({
        code: "one_thread",
        message:
          `${shot.name} took ${percent(shot.waitMs / drawing)} of the drawing and kept ${busy.toFixed(1)} of ${facts.cores} cores busy` +
          `${top === undefined ? "" : `, most of it ${named(top)}`}: its frames wait on one thread, or on the GPU. ` +
          `Views draw on one thread a process: in ${processes} processes, ${processes} at once`,
        next: facts.again,
      })
    }
  }

  // The slowest shot's slowest frame, alone: what it's made of, without the wait of a render.
  if (facts.alone !== undefined) {
    const { frame, shot, took } = facts.alone
    const said = took.parts
      .filter((part) => part.ms >= 0.1)
      .slice(0, 3)
      .map((part) => `${named(part)} ${Screen.perFrame(part.ms, 1)}`)
      .join(", ")
    const gpu = Measure.gpuLines(took.gpu, 3).join(". ")
    found.push({
      code: "slow_frame",
      message:
        `Frame ${frame}, the slowest of ${shot}, takes ${Screen.perFrame(took.sceneMs + took.rasterMs, 1)} alone: ` +
        `building ${Screen.perFrame(took.sceneMs, 1)}, drawing ${Screen.perFrame(took.rasterMs, 1)}${said === "" ? "" : ` (${said})`}. ` +
        `${gpu === "" ? "" : `${gpu}. `}` +
        `Measure it again after a change`,
      next: [...facts.frame, "--at", String(frame), "--output", "frame.png", "--measure"].map(quoted).join(" "),
    })
  }

  // Memory that keeps growing as frames are drawn.
  for (const grown of growth(facts.render)) {
    if (grown.total < 256 || grown.perFrame < 0.5) continue
    const where = facts.render.shots
      .filter((shot) => shot.from < grown.to && shot.to > grown.from)
      .map((shot) => shot.name)
    found.push({
      code: "memory_grows",
      message:
        `Memory grew ${Math.round(grown.total)} MiB over the last ${grown.to - grown.from} frames a process drew, ` +
        `${grown.perFrame.toFixed(1)} MiB a frame${where.length === 0 ? "" : `, in ${where.join(", ")}`}: ` +
        `something may keep what each frame makes, such as a cache in a source`,
    })
  }

  // Preparing that takes much of the render.
  const [first] = facts.prepareParts
  if (facts.prepareMs >= 2000 && facts.prepareMs / Math.max(1, facts.milliseconds) >= 0.3) {
    found.push({
      code: "preparing",
      message:
        `Preparing took ${Screen.clock(facts.prepareMs)} of the render's ${Screen.clock(facts.milliseconds)}` +
        `${first === undefined ? "" : `, most of it ${named(first)} (${Screen.clock(first.ms)})`}`,
    })
  }
  return found
}
