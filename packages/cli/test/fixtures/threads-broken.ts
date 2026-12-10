// A film module that loads on a render's own thread but throws on any other: its sources stay on
// the render's thread. For tests/source-threads.test.ts.
import { isMainThread } from "node:worker_threads"

export { Where } from "./threads.ts"

if (!isMainThread) throw new Error("This module only loads on the main thread")
