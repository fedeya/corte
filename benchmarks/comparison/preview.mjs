// Run beside an installed playwright-core: node preview.mjs WORKSPACE EVIDENCE CHROME [BLOCKS].
// Uses headless Chrome only; fframes's native window needs a different capture harness.
import { spawn } from "node:child_process"
import { mkdir, readFile, writeFile, appendFile } from "node:fs/promises"
import { createWriteStream } from "node:fs"
import { once } from "node:events"
import { join, resolve } from "node:path"
import { setTimeout } from "node:timers/promises"
import { chromium } from "playwright-core"

const [workspaceArg, evidenceArg, browserPath, blocksArg = "6"] = process.argv.slice(2)
if (!workspaceArg || !evidenceArg || !browserPath) {
  throw new Error("Usage: node preview.mjs WORKSPACE EVIDENCE CHROME [BLOCKS]")
}
const workspace = resolve(workspaceArg)
const evidence = resolve(evidenceArg)
const sourceDir = process.env.BENCHMARK_FIXTURES ?? import.meta.dirname
const blocks = Number(blocksArg)
if (!Number.isInteger(blocks) || blocks < 1) throw new Error("BLOCKS must be a positive integer")
await mkdir(evidence)
const browser = await chromium.launch({ executablePath: browserPath, headless: true })
const decoder = await browser.newPage()
const env = { ...process.env, CI: "true", HYPERFRAMES_NO_TELEMETRY: "1", HYPERFRAMES_NO_UPDATE_CHECK: "1" }
const tools = [
  {
    tool: "corte",
    port: 6391,
    file: "GraphicsFilm.ts",
    route: "/",
    // Run the same watcher as the CLI, keeping it in the timed process group for cleanup.
    command: [
      "bun",
      "--watch",
      "--no-clear-screen",
      "node_modules/.bin/corte",
      "preview",
      "GraphicsFilm.ts",
      "--port",
      "6391",
    ],
    environment: { CORTE_PREVIEW_SERVER: "1" },
  },
  {
    tool: "hyperframes",
    port: 6392,
    file: "index.html",
    route: "/#project/hyperframes",
    command: ["node_modules/.bin/hyperframes", "preview", "--foreground", "--no-open", "--port", "6392"],
  },
  {
    tool: "remotion",
    port: 6393,
    file: "remotion.mjs",
    route: "/Signal",
    command: ["node_modules/.bin/remotion", "studio", "remotion.mjs", "--port", "6393", "--no-open"],
  },
]

const observe = async (page, variant) => {
  const limit = performance.now() + 15_000
  while (performance.now() < limit) {
    const pixels = await page.screenshot({ timeout: 3000 })
    const capturedAt = performance.now()
    // Check rendered pixels, not a server response, source text, DOM style, or an event.
    const visible = await decoder.evaluate(
      async ({ data, edited }) => {
        const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob())
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
        const context = canvas.getContext("2d")
        context.drawImage(bitmap, 0, 0)
        const { data: rgb } = context.getImageData(0, 0, bitmap.width, bitmap.height)
        bitmap.close()
        const accent = edited ? [116, 164, 234] : [239, 131, 84]
        let ink = 0
        let color = 0
        for (let i = 0; i < rgb.length; i += 16) {
          if (Math.abs(rgb[i] - 16) < 5 && Math.abs(rgb[i + 1] - 36) < 5 && Math.abs(rgb[i + 2] - 43) < 5) ink++
          if (
            Math.abs(rgb[i] - accent[0]) < 5 &&
            Math.abs(rgb[i + 1] - accent[1]) < 5 &&
            Math.abs(rgb[i + 2] - accent[2]) < 5
          ) {
            color++
          }
        }
        return ink > 1000 && color > 18
      },
      { data: pixels.toString("base64"), edited: variant },
    )
    if (visible) return { pixels, capturedAt }
  }
  throw new Error(`The ${variant ? "edited" : "original"} accent never appeared in the preview`)
}

const measure = async (tool, block) => {
  const project = join(workspace, tool.tool)
  const path = join(project, tool.file)
  const original = await readFile(join(sourceDir, tool.file), "utf8")
  await writeFile(path, original)
  const serverLog = createWriteStream(join(evidence, `${block}-${tool.tool}.log`))
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 } })
  const page = await context.newPage()
  const url = `http://127.0.0.1:${tool.port}${tool.route}`
  const [command, ...args] = tool.command
  const started = performance.now()
  const server = spawn(command, args, {
    cwd: project,
    env: { ...env, ...tool.environment },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  })
  const stopped = once(server, "exit")
  server.stdout.pipe(serverLog, { end: false })
  server.stderr.pipe(serverLog, { end: false })
  let phase = "preview-open"
  try {
    while (true) {
      if (server.exitCode !== null || performance.now() - started > 30_000) {
        throw new Error(`Preview server unavailable: ${url}`)
      }
      try {
        const response = await page.goto(url, { timeout: 5000, waitUntil: "domcontentloaded" })
        if (response?.ok()) break
      } catch {
        // The server can still be starting. Its startup remains on the clock.
      }
      await setTimeout(60)
    }
    const first = await observe(page, false)
    await writeFile(join(evidence, `${block}-${tool.tool}-first.png`), first.pixels)
    await record({ tool: tool.tool, phase, block, renderMs: Math.round(first.capturedAt - started), passed: true })
    phase = "preview-edit"
    const edited = performance.now()
    await writeFile(path, original.replace("#EF8354", "#74A4EA"))
    const next = await observe(page, true)
    await writeFile(join(evidence, `${block}-${tool.tool}-edited.png`), next.pixels)
    await record({ tool: tool.tool, phase, block, renderMs: Math.round(next.capturedAt - edited), passed: true })
  } catch (error) {
    const elapsed = Math.round(performance.now() - started)
    await page
      .screenshot({ path: join(evidence, `${block}-${tool.tool}-failure.png`), timeout: 3000 })
      .catch(() => undefined)
    await record({ tool: tool.tool, phase, block, renderMs: elapsed, passed: false, error: String(error) })
    if (phase === "preview-open") {
      await record({
        tool: tool.tool,
        phase: "preview-edit",
        block,
        renderMs: 0,
        passed: false,
        error: "Original preview never showed the frame",
      })
    }
  } finally {
    await context.close()
    if (server.pid !== undefined) {
      if (server.exitCode === null && server.signalCode === null) process.kill(-server.pid, "SIGKILL")
      await stopped
    }
    serverLog.end()
    await writeFile(path, original)
  }
}

const record = async (row) => {
  await appendFile(join(evidence, "trials.jsonl"), `${JSON.stringify({ case: "graphics", ...row })}\n`)
  console.log(row.tool, row.block, row.phase, row.passed ? row.renderMs : row.error)
}

try {
  for (let block = 0; block <= blocks; block++) {
    for (let index = 0; index < tools.length; index++) await measure(tools[(index + block) % tools.length], block)
  }
} finally {
  await browser.close()
}
