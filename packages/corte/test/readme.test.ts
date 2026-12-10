import { describe, expect, it } from "@effect/vitest"
import { readFileSync } from "node:fs"
import * as Readme from "../../../scripts/readme.ts"

const options = { repository: "https://github.com/fedeya/corte", ref: "v1.2.3", repoOnly: ["Developing"] }

describe("the README npm shows", () => {
  it("links nothing relative, read without the parser that made it", () => {
    const made = Readme.forNpm(readFileSync(new URL("../../../README.md", import.meta.url), "utf8"), options)
    if (!("readme" in made)) throw new Error(`missing ${made.missing.join(", ")}`)
    // Every `](` and `src=`/`href=` outside code blocks, by a plainer reading than the parser's.
    const prose = made.readme.replaceAll(/^```[\s\S]*?^```/gm, "")
    const targets = [...prose.matchAll(/\]\(([^)\s]+)\)|\b(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? m[2])
    expect(targets.length).toBeGreaterThan(5)
    expect(targets.filter((target) => !/^(https?:|mailto:|#)/.test(target ?? ""))).toEqual([])
    expect(made.readme).not.toMatch(/^## Developing/m)
  })

  it("makes a link whose text is code absolute, and leaves one written inside code as it is", () => {
    const made = Readme.forNpm(
      "[`pelota`](examples/pelota/Pelota.ts) ![seal](./seal.svg) `[x](y)`\n```md\n[z](w)\n```\n## Developing\nx\n",
      options,
    )
    expect(made).toEqual({
      readme:
        "[`pelota`](https://github.com/fedeya/corte/blob/v1.2.3/examples/pelota/Pelota.ts) ![seal](https://raw.githubusercontent.com/fedeya/corte/v1.2.3/seal.svg) `[x](y)`\n```md\n[z](w)\n```\n",
    })
    expect(Readme.relativeTargets("[`pelota`](examples/pelota/Pelota.ts) `[x](y)`")).toEqual([
      "examples/pelota/Pelota.ts",
    ])
  })

  it("names a section to leave out that isn't there", () => {
    expect(Readme.forNpm("# corte\n", options)).toEqual({ missing: ["Developing"] })
  })
})
