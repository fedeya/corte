import { describe, expect, it } from "@effect/vitest"
import { Result } from "effect"
import * as Docs from "../src/docs.ts"

// A reference as scripts/api.ts writes it, cut down: a module whose Schema has a field with fields
// of its own, and the vocabulary's tag with a method.
const reference: Docs.Reference = {
  corte: "0.2.0",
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
              inside: "material",
            },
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
    material: [
      { name: "roughness", signature: "roughness?: number", doc: "How rough its surface is, from 0 to 1." },
      {
        name: "coat",
        signature: "coat?: { roughness?: number }",
        doc: "A clear coat over it.\n\nAs lacquer on a car.",
        inside: "coat",
      },
    ],
    coat: [{ name: "roughness", signature: "roughness?: number", doc: "The coat's own roughness." }],
    h: [{ name: "box", signature: 'box: Figure<"box">', doc: "A box.", inside: "box" }],
    box: [{ name: "material", signature: "material(value: Material)", doc: "What it's made of." }],
  },
}

// The Markdown a name shows, the item it finds, or the error it gets.
const shown = (name: string | undefined) =>
  Docs.markdown(Result.getOrThrow(Docs.find(reference, name)), reference.corte)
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
    expect(text).toContain("- **whoosh**: Air moving past.")
  })

  it("shows an export whole, and what goes inside it by its first paragraph, pointing at the rest", () => {
    const text = shown("Space.Material")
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
