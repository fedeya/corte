import { Schema } from "effect"
import { load, versions as index } from "virtual:corte-docs/reference"
import { ModuleSummary } from "./reference.ts"
import { Version } from "./versions.ts"

// corte's modules as the site lists them, for each version of the docs. Each module's reference is
// in a module of its own (`content.ts`), which only its page loads.

const editions = Schema.decodeUnknownSync(
  Schema.Record(Version, Schema.Struct({ label: Schema.String, modules: Schema.Array(ModuleSummary) })),
)(index)

/** The modules of `version`'s API reference. */
export const modulesOf = (version: Version) => editions[version].modules

/** Loads a module's reference: the module and its code's tokens. */
export const loadModule = (version: Version, slug: string) => load[`${version}/${slug}`]?.()
