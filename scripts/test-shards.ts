import { relative, sep } from "node:path"

import { BaseSequencer, type TestSpecification } from "vitest/node"

// Rounded durations from Linux CI. Give shorter and new files a one-second weight.
const slowFiles = new Map<string, number>([
  ["tests/agent-pilot.test.ts", 10],
  ["tests/audio.test.ts", 5],
  ["tests/cli-json.test.ts", 25],
  ["tests/delivery.test.ts", 20],
  ["tests/dsp-limiter.test.ts", 8],
  ["tests/dsp-resample.test.ts", 4],
  ["tests/find-cli.test.ts", 14],
  ["tests/footage.test.ts", 23],
  ["tests/hearing.test.ts", 12],
  ["tests/incremental-cli.test.ts", 5],
  ["tests/listen.test.ts", 5],
  ["tests/mix-changes.test.ts", 6],
  ["tests/mix-strips.test.ts", 4],
  ["tests/nest-span-reach.test.ts", 4],
  ["tests/render-sound.test.ts", 7],
  ["tests/rhythm.test.ts", 10],
  ["tests/video-windows.test.ts", 6],
  ["tests/yuv.test.ts", 5],
])

export class TimedShards extends BaseSequencer {
  override async shard(files: Array<TestSpecification>): Promise<Array<TestSpecification>> {
    const { root, shard } = this.ctx.config
    if (shard === undefined) return files

    const ordered = files.map((file) => {
      const path = relative(root, file.moduleId).split(sep).join("/")
      return { file, path, seconds: slowFiles.get(path) ?? 1 }
    })
    ordered.sort((a, b) => b.seconds - a.seconds || a.path.localeCompare(b.path, "en"))

    const shards = Array.from({ length: shard.count }, () => ({ files: new Array<TestSpecification>(), seconds: 0 }))
    for (const entry of ordered) {
      // Place the largest remaining file on the shard with the least estimated work.
      const lightest = shards.reduce((least, next) => (next.seconds < least.seconds ? next : least))
      lightest.files.push(entry.file)
      lightest.seconds += entry.seconds
    }
    return shards[shard.index - 1]?.files ?? []
  }
}
