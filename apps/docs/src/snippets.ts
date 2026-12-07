// Code the site's own pages show, outside the guides and the reference: the build highlights each
// (`content.ts`), and `virtual:corte-docs/snippets` has their tokens.

import { packageName } from "@corte/core/internal/package-name"

/** How to start: corte, and its skills for the reader's agent. */
export const install = { code: `bun add ${packageName} && bunx corte install skill`, language: "sh" } as const

/** Every snippet the build highlights. */
export const snippets = [install]
