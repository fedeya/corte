import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { Schema } from "effect"
import { defineConfig } from "tsdown"

// Bundles the internal @corte/* workspace packages, code and types, into the one published package.
// Real dependencies and peers (effect, the Skia platform package) stay imports.
const internal = /^@corte\//
const packages = resolve(import.meta.dirname, "..")

// The declaration build resolves @corte/* through node_modules symlinks and would treat it as a
// library. Point it at the real sources instead, using each internal package's own `exports`.
const decodeManifest = Schema.decodeSync(
  Schema.fromJsonString(Schema.Struct({ name: Schema.String, exports: Schema.Record(Schema.String, Schema.String) })),
)
const sourcePaths = Object.fromEntries(
  [
    "assets",
    "audio",
    "shapes",
    "core",
    "effects",
    "geometry",
    "kit",
    "motion",
    "physics",
    "rigging",
    "runtime",
    "space",
    "speech",
    "skia",
    "cli",
  ].flatMap((folder) => {
    const manifest = decodeManifest(readFileSync(resolve(packages, folder, "package.json"), "utf8"))
    return Object.entries(manifest.exports).map(([subpath, target]) => [
      manifest.name + subpath.slice(1),
      [resolve(packages, folder, target)],
    ])
  }),
)

export default defineConfig({
  entry: ["src/**/*.ts"],
  format: "esm",
  platform: "node",
  target: "es2022",
  fixedExtension: false,
  sourcemap: true,
  clean: true,
  dts: {
    generator: "tsc",
    // The workspace tsconfig only type-checks; declarations need emit turned back on.
    compilerOptions: { noEmit: false, declaration: true, emitDeclarationOnly: true, paths: sourcePaths },
  },
  deps: { alwaysBundle: [internal], onlyBundle: [internal], dts: { alwaysBundle: [internal] } },
})
