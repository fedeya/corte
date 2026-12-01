import { readFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { defineConfig } from "tsdown"

// Bundles the internal @corte/* workspace packages, code and types, into the one published package.
// Real dependencies (effect, @effect/ui, resvg, the Skia platform package) stay imports.
const internal = /^@corte\//
const packages = resolve(dirname(fileURLToPath(import.meta.url)), "..")

// The declaration build resolves @corte/* through node_modules symlinks and would treat it as a
// library. Point it at the real sources instead, using each internal package's own `exports`.
const sourcePaths = Object.fromEntries(
  ["core", "skia", "cli"].flatMap((folder) => {
    const manifest: { name: string; exports: Record<string, string> } = JSON.parse(
      readFileSync(resolve(packages, folder, "package.json"), "utf8"),
    )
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
