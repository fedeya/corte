import { performance } from "node:perf_hooks"
import { join } from "node:path"
import { openBrowser, renderMedia, selectComposition } from "@remotion/renderer"

const [mode, serveUrl, directory, ...accents] = process.argv.slice(2)
if (!["retained", "restarted"].includes(mode) || !serveUrl || !directory || accents.length !== 5) {
  throw new Error("Expected retained|restarted, a bundle, an output directory, and five accent colors")
}

let browser
try {
  for (const accent of accents) {
    const start = performance.now()
    try {
      browser ??= await openBrowser("chrome")
      const inputProps = { accent }
      const composition = await selectComposition({ serveUrl, id: "Signal", inputProps, puppeteerInstance: browser })
      await renderMedia({
        serveUrl,
        composition,
        inputProps,
        puppeteerInstance: browser,
        codec: "h264",
        muted: true,
        colorSpace: "bt709",
        crf: 18,
        x264Preset: "veryfast",
        hardwareAcceleration: "disable",
        outputLocation: join(directory, `${accent.slice(1)}.mp4`),
      })
      console.log(JSON.stringify({ accent, renderMs: Math.round(performance.now() - start) }))
    } finally {
      if (mode === "restarted") {
        await browser?.close({ silent: true })
        browser = undefined
      }
    }
  }
} finally {
  await browser?.close({ silent: true })
}
