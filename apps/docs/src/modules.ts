import { Schema } from "effect"
import { load, modules as index } from "virtual:corte-docs/reference"
import { ModuleSummary } from "./reference.ts"

// corte's modules as the site lists them. Each module's reference is in a module of its own
// (`content.ts`), which only its page loads.

export const modules = Schema.decodeUnknownSync(Schema.Array(ModuleSummary))(index)

/** Loads a module's reference: the module and its code's tokens. */
export const loadModule = (slug: string) => load[slug]?.()
