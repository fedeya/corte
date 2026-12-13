import * as SchemaAST from "effect/SchemaAST"

export const components = (ast: SchemaAST.AST): number | undefined => {
  const type = SchemaAST.toType(ast)
  if (type._tag === "Number") return 1
  if (type._tag === "String") return 3
  if (type._tag === "Literal") {
    if (typeof type.literal === "number") return 1
    if (typeof type.literal === "string") return 3
    return undefined
  }
  if (type._tag === "Union") {
    const widths = new Set(type.types.map(components))
    return widths.size === 1 ? widths.values().next().value : undefined
  }
  if (type._tag !== "Arrays" || type.rest.length > 0) return undefined
  if (!type.elements.every((element) => components(element) === 1)) return undefined
  const length = type.elements.length
  return length >= 2 && length <= 4 ? length : undefined
}
