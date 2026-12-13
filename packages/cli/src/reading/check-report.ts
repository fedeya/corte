import * as Cause from "effect/Cause"
import * as Schema from "effect/Schema"
import * as SchemaTransformation from "effect/SchemaTransformation"
import * as Movie from "@corte/core/Movie"
import { problemOf } from "../terminal/report.ts"

/**
 * `--safe-area` as it's typed: one share for every edge, `0.05`, or four, in CSS's order, top,
 * right, bottom and left: `0.15,0.18,0.35,0.11` is what TikTok, Reels and Shorts all leave clear
 * at 9:16.
 */
export const SafeAreaText = Schema.String.check(
  Schema.makeFilter((text) => {
    const shares = text.split(",").map((part) => (part.trim() === "" ? Number.NaN : Number(part.trim())))
    if (shares.length !== 1 && shares.length !== 4) {
      return `Expected one share for every edge (0.05) or four, top,right,bottom,left (0.15,0.18,0.35,0.11), not "${text}"`
    }
    return shares.every((share) => Schema.is(Movie.SafeArea.fields.top)(share))
      ? true
      : `Each share of "${text}" is a number from 0 to 0.45, a share of the frame's height or width`
  }),
).pipe(
  Schema.decodeTo(
    Movie.SafeArea,
    SchemaTransformation.transform({
      decode: (text: string): Movie.SafeArea => {
        const [top = 0, right = top, bottom = top, left = right] = text.split(",").map((part) => Number(part.trim()))
        return { top, right, bottom, left }
      },
      encode: ({ top, right, bottom, left }: Movie.SafeArea) =>
        top === right && right === bottom && bottom === left ? `${top}` : `${top},${right},${bottom},${left}`,
    }),
  ),
)

type NodeFinding = Extract<Movie.CheckError | Movie.CheckWarning, { readonly node: string }>
type PrintedNode = Omit<NodeFinding, "texture" | "box"> & {
  readonly box: NonNullable<NodeFinding["box"]>
  readonly within?: NodeFinding["box"]
  readonly asset?: string
  readonly text?: string
  readonly missing?: ReadonlyArray<string>
}

// The command groups findings by section. Keep that wire format and the original
// code for a failed frame, without serializing the Effect cause.
export const reportOf = <E>(
  { durationInFrames: frames, startFrame, errors, warnings }: Movie.CheckReport<E>,
  selected: boolean,
) => {
  const undeclared = errors.flatMap((error) => {
    if (error.code !== "undeclared_asset") return []
    const { kind, key, firstFrame, lastFrame, frames, message } = error
    return [{ kind, key, firstFrame, lastFrame, frames, message }]
  })
  const broken = errors.flatMap((error) => {
    const { firstFrame, frames } = error
    if (error.code === "frame_failed") {
      const { code, message } = problemOf(Cause.squash(error.cause))
      return [{ firstFrame, frames, code, message }]
    }
    if (error.code === "text_without_font" && error.box === undefined) {
      return [{ firstFrame, frames, code: "text_without_font_error", message: error.message }]
    }
    return []
  })
  const picture = [...errors, ...warnings]
    .flatMap((finding): ReadonlyArray<PrintedNode> => {
      if (!("node" in finding) || finding.box === undefined) return []
      if (finding.code === "text_overlap") return [finding]
      const { texture: _, ...entry } = finding
      return [{ ...entry, box: finding.box }]
    })
    .sort((a, b) => a.firstFrame - b.firstFrame)
  const footage = warnings
    .filter((warning) => "video" in warning)
    .map((warning) => {
      if (!("nest" in warning)) return { ...warning, nest: undefined }
      const { local, ...entry } = warning
      return { ...entry, ...local }
    })
  return {
    frames,
    ...(selected ? { startFrame, endFrame: startFrame + frames } : {}),
    undeclared,
    broken,
    picture,
    footage,
  }
}

/** `corte check` found something: its report is out already. */
export class CheckFailed extends Schema.TaggedError<CheckFailed>()("CheckFailed", {
  message: Schema.String,
  /** Its report is out already: say nothing more on stdout. */
  reported: Schema.Literal(true),
}) {}
