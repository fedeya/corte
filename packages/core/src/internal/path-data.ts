const arity = new Map<string, number>([
  ["M", 2],
  ["L", 2],
  ["H", 1],
  ["V", 1],
  ["C", 6],
  ["S", 4],
  ["Q", 4],
  ["T", 2],
  ["A", 7],
  ["Z", 0],
])

/** Reads SVG path data, including implicit segments and adjacent arc flags. */
export const scan = (data: string, visit?: (command: string, values: ReadonlyArray<number>) => void): boolean => {
  const commands = /[MmLlHhVvCcSsQqTtAaZz]/y
  const numbers = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
  const flags = /[01]/y
  const whitespace = /[ \t\n\r]*/y
  let index = 0
  const read = (token: RegExp) => {
    token.lastIndex = index
    const match = token.exec(data)
    if (match === null) return undefined
    index = token.lastIndex
    return match[0]
  }

  let command = ""
  read(whitespace)
  while (index < data.length) {
    const explicit = read(commands)
    if (explicit === undefined) {
      if (command === "" || command.toUpperCase() === "Z") return false
    } else {
      if (command === "" && explicit.toUpperCase() !== "M") return false
      command = explicit
    }
    const upper = command.toUpperCase()
    const values: Array<number> = []
    const count = arity.get(upper) ?? 0
    for (let i = 0; i < count; i++) {
      read(whitespace)
      if ((i > 0 || explicit === undefined) && data[index] === ",") {
        index++
        read(whitespace)
      }
      const value = Number(read(upper === "A" && (i === 3 || i === 4) ? flags : numbers))
      if (!Number.isFinite(value)) return false
      values.push(value)
    }
    visit?.(command, values)
    if (upper === "M") command = command === "M" ? "L" : "l"
    read(whitespace)
  }
  return command !== ""
}
