/** A prefix in JavaScript string indices, counting each inline box as one object replacement character. */
export const prefix = <Run extends { readonly text: string }>(
  runs: ReadonlyArray<Run>,
  end: number,
  isBox: (run: Run) => boolean,
) => {
  const kept: Array<Run> = []
  let at = 0
  for (const run of runs) {
    if (at >= end) break
    const length = isBox(run) ? 1 : run.text.length
    kept.push(at + length <= end ? run : { ...run, text: run.text.slice(0, end - at) })
    at += length
  }
  return kept
}

/** The ellipsis takes the style of the last letter. A badge stays whole, with the ellipsis outside. */
export const keptRuns = <Run extends { readonly text: string; readonly box?: unknown }>(
  runs: ReadonlyArray<Run>,
  cut: number,
) => {
  const kept = prefix(runs, cut, (run) => run.box !== undefined)
  const last = kept.at(-1)
  if (last === undefined || last.box !== undefined) return [...kept, { text: "…" }]
  kept[kept.length - 1] = { ...last, text: `${last.text}…` }
  return kept
}
