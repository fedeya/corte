import * as Schema from "effect/Schema"

/** The FFmpeg tool a failure names. */
export const Tool = Schema.Literals(["ffmpeg", "ffprobe"])
export type Tool = typeof Tool.Type

/**
 * FFmpeg couldn't run: most often, it isn't installed. Videos, textures and the export all use it,
 * so `AssetError`, `SpaceError` and `EncoderError` share this reason.
 *
 * @category errors
 */
export class FfmpegUnavailableError extends Schema.TaggedError<FfmpegUnavailableError>("corte/FfmpegUnavailableError")(
  "FfmpegUnavailableError",
  { tool: Tool, cause: Schema.Defect() },
) {
  /** Installing FFmpeg fixes it. */
  get needsInstall(): boolean {
    return true
  }

  override get message(): string {
    return `Cannot run ${this.tool}. Install FFmpeg (with libx264, and libvpx for WebM) and make it available on PATH.`
  }
}
