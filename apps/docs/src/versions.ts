import { Schema } from "effect"

// The two versions of the docs the site shows. `released` is what `npm install corte-video` gives:
// its guides and API reference come from that package (apps/docs/package.json pins it as
// `corte-released`), at /docs and /api. `next` is this checkout, what's on main and not released
// yet, at /next/docs and /next/api, kept out of search.

export const Version = Schema.Literals(["released", "next"])
export type Version = typeof Version.Type
