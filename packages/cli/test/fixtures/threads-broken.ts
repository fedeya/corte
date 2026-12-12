// A film module that loads on a render's own thread but throws on any other: its sources stay on
// the render's thread. For tests/source-threads.test.ts.
import { isMainThread } from "node:worker_threads"

import { Schema } from "effect"
import { Pixels } from "corte-video"

export const Where = Pixels.source("Where", {
  params: Schema.Struct({ wait: Schema.Int }),
  draw: ({ rgba }, { wait }) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    rgba.set([255, 0, 0, 255])
  },
})

if (!isMainThread) throw new Error("This module only loads on the main thread")
