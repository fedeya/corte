// Renders the projector's clatter, the loop the home page plays as fast as the reader turns the reel,
// to an MP3 in public/rollo, through FFmpeg. The band is played on recorded instruments instead, by
// examples/rollo/scripts/band.ts. Run this after changing src/rollo/clatter.ts:
//   bun scripts/rollo-audio.ts
// An MP3 pads its start and end, so a loop would click at the seam. Each is written with half a
// second of its own end before it and of its start after it, and the page loops the middle
// (src/rollo/cinema.ts, `loops`): wherever the decoder puts the seam, the sound either side of it
// is the loop's own.
import { spawnSync } from "node:child_process"
import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { clatterLoop, rate } from "../src/rollo/clatter.ts"

const wav = (samples: Float32Array): Uint8Array => {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2))
  const text = (at: number, value: string) => {
    for (let index = 0; index < value.length; index++) {
      data.setUint8(at + index, value.charCodeAt(index))
    }
  }
  text(0, "RIFF")
  data.setUint32(4, 36 + samples.length * 2, true)
  text(8, "WAVEfmt ")
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, 1, true)
  data.setUint32(24, rate, true)
  data.setUint32(28, rate * 2, true)
  data.setUint16(32, 2, true)
  data.setUint16(34, 16, true)
  text(36, "data")
  data.setUint32(40, samples.length * 2, true)
  samples.forEach((sample, i) => data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32_767, true))
  return new Uint8Array(data.buffer)
}

/** Seconds of the loop's own sound on either side of it. */
const pad = 0.5

const directory = mkdtempSync(join(tmpdir(), "rollo-"))
const out = join(import.meta.dirname, "../public/rollo")
const loops: ReadonlyArray<readonly [string, Float32Array]> = [["clatter", clatterLoop()]]
for (const [name, samples] of loops) {
  const edge = Math.min(samples.length, Math.round(pad * rate))
  const padded = new Float32Array(samples.length + edge * 2)
  padded.set(samples.subarray(samples.length - edge), 0)
  padded.set(samples, edge)
  padded.set(samples.subarray(0, edge), edge + samples.length)
  const source = join(directory, `${name}.wav`)
  writeFileSync(source, wav(padded))
  const encode = spawnSync(
    "ffmpeg",
    ["-loglevel", "error", "-y", "-i", source, "-b:a", "96k", join(out, `${name}.mp3`)],
    { encoding: "utf8" },
  )
  if (encode.status !== 0) {
    throw new Error(`ffmpeg failed on ${name}: ${encode.stderr}`)
  }
  process.stdout.write(`${name}: ${(samples.length / rate).toFixed(3)} s loop → public/rollo/${name}.mp3\n`)
}
