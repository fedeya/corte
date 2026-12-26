import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import * as Docs from "../src/docs.ts"

// A reference as scripts/api.ts writes it, cut down: a module whose Schema has a field with fields
// of its own, and the vocabulary's tag with a method.
const reference: Docs.Reference = {
  corte: "0.2.0",
  examples: [],
  connections: {},
  modules: [
    {
      name: "Space",
      group: "authoring",
      summary: "3D views with meshes, materials and lights.\n\nMore about it.",
      categories: [
        {
          name: "worlds",
          entries: [
            {
              name: "Material",
              kind: "const",
              signature: "const Material: Schema.Struct<…>",
              doc: "What a thing is made of.\n\nWithout one, it's matte.",
              also: ["surface finish", "PBR"],
              inside: "material",
            },
            { name: "Sky", kind: "type", signature: "type Sky = Gradient | Panorama", doc: "", inside: "sky" },
            { name: "H", kind: "type", signature: "export type H = Spatial.Helper", doc: "", inside: "h" },
          ],
        },
      ],
    },
    {
      name: "Foley",
      group: "kit",
      summary: "A catalog of sound effects.",
      categories: [
        {
          name: "effects",
          entries: [{ name: "whoosh", kind: "function", signature: "function whoosh()", doc: "Air moving past." }],
        },
      ],
    },
  ],
  types: {
    sky: [
      { name: "kind", signature: 'kind: "gradient" | "panorama"', doc: "" },
      { name: "strength", signature: "strength?: number", when: 'kind = "panorama"', doc: "The brightness." },
    ],
    material: [
      { name: "roughness", signature: "roughness?: number", doc: "How rough its surface is, from 0 to 1." },
      {
        name: "coat",
        signature: "coat?: { roughness?: number }",
        doc: "A clear coat over it.\n\nAs lacquer on a car.",
        also: ["car paint", "varnish"],
        inside: "coat",
      },
    ],
    coat: [{ name: "roughness", signature: "roughness?: number", doc: "The coat's own roughness." }],
    h: [{ name: "box", signature: 'box: Figure<"box">', doc: "A box.", inside: "box" }],
    box: [{ name: "material", signature: "material(value: Material)", doc: "What it's made of." }],
  },
}

// The Markdown a name shows, the item it finds, or the error it gets.
const shown = (name: string | undefined, full = false) =>
  Docs.markdown(Docs.answer(Result.getOrThrow(Docs.find(reference, name)), full), reference.corte)
const found = (name: string) => Result.getOrThrow(Docs.find(reference, name))
const item = (name: string) => {
  const result = found(name)
  if (result._tag !== "Item") throw new Error(`${name} is a ${result._tag}`)
  return result
}
const unknown = (name: string) => Result.getOrThrow(Result.flip(Docs.find(reference, name)))

describe("corte docs", () => {
  it("lists the modules by what they're for, each by its summary's first sentence, under the version", () => {
    const text = shown(undefined)
    expect(text).toContain("# corte-video 0.2.0")
    expect(text).toContain("- **Space**: 3D views with meshes, materials and lights.")
    expect(text).not.toContain("More about it.")
    expect(text).toContain("## Catalogs, from corte-video/kit")
    // The vocabularies are found by their `H`, not named by hand.
    expect(text).toContain("`Space.H`")
  })

  it("shows a module with its import and its exports by category", () => {
    const text = shown("Foley")
    expect(text).toContain('import { Foley } from "corte-video/kit"')
    expect(text).toContain("## effects")
    expect(text).toContain("whoosh")
    expect(text).not.toContain("Air moving past.")
    expect(shown("Foley", true)).toContain("- **whoosh**: Air moving past.")
  })

  it("summarizes a large catalog without hiding its descriptions from search or --full", () => {
    const entries = Array.from({ length: 100 }, (_, index) => ({
      name: `Face${index}`,
      kind: "function" as const,
      signature: `function Face${index}()`,
      doc: index === 42 ? "A condensed face." : "An upright face.",
    }))
    const module: Docs.Module = {
      name: "Fonts",
      group: "authoring",
      summary: "Fonts.",
      categories: [{ name: "families", entries }],
    }
    const catalog: Docs.Found = { _tag: "Module", module }
    const brief = Docs.markdown(Docs.answer(catalog, false), reference.corte)
    expect(brief).toContain("100 names")
    expect(brief).toContain("corte docs Fonts --full")
    expect(brief).not.toContain("Face42")
    expect(Docs.markdown(Docs.answer(catalog, true), reference.corte)).toContain("**Face42**: A condensed face.")
    expect(Docs.search({ ...reference, modules: [module] }, "condensed")[0]?.name).toBe("Fonts.Face42")
  })

  it("keeps an item's own docs and indexes children until asked to expand them", () => {
    const text = shown("Space.Material")
    expect(text).toContain("Without one, it's matte.")
    expect(text).toContain("roughness, coat")
    expect(text).toContain("corte docs Space.Material --full")
    expect(text).not.toContain("A clear coat")
    expect(shown("Space.Material.coat")).toContain("As lacquer on a car.")
    const compact = Docs.answer(found("Space.Material"), false)
    expect(compact.kind === "item" && compact.inside).toEqual([{ name: "roughness" }, { name: "coat" }])
    expect(Docs.answer(found("Space.Material"), true)).toMatchObject({
      kind: "item",
      inside: [{ path: "Space.Material.roughness" }, { path: "Space.Material.coat" }],
    })
  })

  it("shows an export whole, and what goes inside it by its first paragraph, pointing at the rest", () => {
    const text = shown("Space.Material", true)
    expect(text).toContain("Without one, it's matte.")
    expect(text).toContain("### roughness")
    expect(text).toContain("A clear coat over it.")
    expect(text).not.toContain("As lacquer on a car.")
    expect(text).toContain("More: `corte docs Space.Material.coat`")
    // A member whose doc is all there is, with nothing inside, points nowhere.
    expect(text).not.toContain("corte docs Space.Material.roughness")
  })

  it("follows a name down through fields and the vocabulary's methods", () => {
    const coat = item("Space.Material.coat")
    expect(coat.doc).toBe("A clear coat over it.\n\nAs lacquer on a car.")
    expect(coat.inside.map((member) => member.name)).toEqual(["roughness"])
    expect(item("Space.H.box.material").doc).toBe("What it's made of.")
  })

  it("keeps variant restrictions in the index, the expanded list and the field itself", () => {
    for (const text of [shown("Space.Sky"), shown("Space.Sky", true), shown("Space.Sky.strength")]) {
      expect(text).toContain('strength (`kind = "panorama"`)')
    }
    expect(Docs.answer(found("Space.Sky.strength"), false)).toMatchObject({ when: 'kind = "panorama"' })
  })

  it("suggests a missing intermediate step without accepting an invalid path", () => {
    expect(unknown("Space.H.material").next).toBe("corte docs Space.H.box.material")
  })

  it("points a member at the export that defines what's inside it", () => {
    // `h.box.material` takes a Material: its fields are `Space.Material`'s, shown under that one name.
    const types = {
      ...reference.types,
      box: [
        { name: "material", signature: "material(value: Material)", doc: "What it's made of.", inside: "material" },
      ],
    }
    const linked = Docs.find({ ...reference, types }, "Space.H.box")
    const material = Result.getOrThrow(linked)
    expect(material._tag === "Item" && material.inside[0]?.path).toBe("Space.Material")
  })

  it("fails a path into a module that goes nowhere with the nearest names and the command that shows it", () => {
    const error = unknown("Space.Materal")
    expect(error.suggestions).toEqual(["Space.Material"])
    expect(error.message).toBe("Space has no Materal. Did you mean Space.Material?")
    expect(error.next).toBe("corte docs Space.Material")
    expect(unknown("Space.Material.cot").message).toBe("Space.Material has no cot. Did you mean Space.Material.coat?")
  })

  it("searches text that isn't a path, the names that are or hold it first", () => {
    const result = found("coat")
    expect(result._tag).toBe("Search")
    if (result._tag !== "Search") return
    expect(result.matches[0]?.name).toBe("Space.Material.coat")
    expect(result.matches.map((match) => match.name)).toContain("Space.Material.coat.roughness")
    // A word matches by its stem, and in any case.
    const plural = found("Coats")
    expect(plural._tag === "Search" && plural.matches[0]?.name).toBe("Space.Material.coat")
  })
})

describe("searching by example", () => {
  const graph: Docs.Reference = {
    ...reference,
    examples: [
      {
        source: "examples/Rain.ts",
        title: "Rain",
        context: "Drops on a window.",
        uses: ["Space.Sky", "Space.Material"],
      },
      { source: "examples/Sunset.ts", title: "Sunset", context: "Dusk", uses: ["Space.Sky"] },
    ],
  }

  it("shows the specific API ahead of shared setup and preserves the evidence in both formats", () => {
    const results = Docs.answer(Result.getOrThrow(Docs.find(graph, "rain")), false)
    expect(results.kind === "search" && results.matches[0]).toMatchObject({
      name: "Space.Material",
      example: "examples/Rain.ts",
    })
    expect(Docs.markdown(results, graph.corte)).toContain("`examples/Rain.ts` uses Space.Material, Space.Sky")
    const detail = Docs.answer(Result.getOrThrow(Docs.find(graph, "Space.Material")), false)
    expect(detail.kind === "item" && detail.examples).toEqual(["examples/Rain.ts"])
    expect(Docs.search(graph, "window")[0]?.name).toBe("Space.Material")
  })

  it("distinguishes a matching type from a demonstrated use", () => {
    const links = {
      ...reference,
      connections: {
        "Foley.whoosh": { accepts: ["Space.Sky"], returns: ["Space.Material"] },
        "Space.H": { accepts: ["Space.Material"], returns: [] },
      },
    }
    const item = Docs.answer(Result.getOrThrow(Docs.find(links, "Foley.whoosh")), false)
    expect(item).toMatchObject({ consumers: ["Space.H"], examples: [] })
    expect(Docs.answer(Result.getOrThrow(Docs.find(links, "Space.Material")), false)).toMatchObject({
      producers: ["Foley.whoosh"],
    })
  })

  it("finds complete alternate terms on exports and fields without leaking them into the docs", () => {
    const search = Docs.index(reference)
    expect(search("pbr")[0]?.name).toBe("Space.Material")
    expect(search("surface-finish")[0]?.name).toBe("Space.Material")
    expect(search("metallic car paint")[0]?.name).toBe("Space.Material.coat")
    expect(search("varnish")[0]?.name).toBe("Space.Material.coat")
    expect(search("varnish coat")[0]?.name).toBe("Space.Material.coat")
    expect(search("varnish sky").map(({ name }) => name)).not.toContain("Space.Material.coat")
    expect(search("paint")).toEqual([])
    expect(search("finish")).toEqual([])
    expect(shown("Space.Material", true)).not.toContain("surface finish")
    expect(shown("Space.Material.coat")).not.toContain("varnish")
  })

  it("can use one informative term and never finds rain inside grain", () => {
    const extra: Docs.Module = {
      name: "Look",
      group: "kit",
      summary: "Effects",
      categories: [
        {
          name: "filters",
          entries: [{ name: "grain", doc: "Film grain", kind: "function", signature: "function grain()" }],
        },
      ],
    }
    const catalog = { ...graph, modules: [...graph.modules, extra] }
    expect(Docs.search(catalog, "rain")).not.toContainEqual(expect.objectContaining({ name: "Look.grain" }))
    expect(Docs.search(catalog, "unknown rain")[0]?.name).toBe("Space.Material")
    expect(Docs.search(catalog, "film grain")[0]?.name).toBe("Look.grain")
    expect(shown("noSuchEffect")).toContain("Try a different term")
  })
})
