// Code the site's own pages show, outside the guides and the reference: the build highlights each
// (`content.ts`), and `virtual:corte-docs/snippets` has their tokens.

/**
 * How to start: corte, and its skills for the reader's agent. corte is on npm as corte-video for now:
 * the alias installs it under its own name.
 */
export const install = { code: "bun add corte@npm:corte-video && bunx corte install skill", language: "sh" } as const

/** Every snippet the build highlights. */
export const snippets = [install]
