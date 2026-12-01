import cloudflare from "@cloudflare/oxlint-config"
import { strict as effect } from "@effect/tsgo/oxlint-presets"
import { defineConfig } from "oxlint"

// Cloudflare's preset, on top of nkzw's, for type safety and promise handling, and Effect's own
// rules from @effect/tsgo, both as errors. Run with `bun run lint`, which starts Oxlint through
// `effect-tsgo` so the Effect rules and the type-aware ones run on the Effect-patched tsrs.

// @effect/vitest registers tests as `it.effect(...)`, `it.live(...)` and their modifiers. Test
// rules only know plain `it` and `test`, so list every form that takes a test body.
const modifiers = ["", ".skip", ".only", ".fails", ".skipIf", ".runIf", ".each", ".prop"]
const testBlocks = [
  ...["it.effect", "it.live"].flatMap((tester) => modifiers.map((modifier) => `${tester}${modifier}`)),
  "it.prop",
]

export default defineConfig({
  extends: [cloudflare, effect],
  env: cloudflare.env,
  options: { typeAware: true },
  ignorePatterns: [
    ...cloudflare.ignorePatterns,
    // Agent skills: links to skills/corte, which is linted there, and vendored skills.
    ".agents/**",
    ".claude/**",
    "**/dist/**",
    "out/**",
    "apps/docs/src/generated/**",
    "packages/space-native/target/**",
  ],
  rules: {
    // Every public module of corte is a namespace (`corte/Scene`, `Scene.rect`), as in Effect, and
    // modules are imported whole where they're composed: `import * as Scene from "./scene.ts"`.
    "import/no-namespace": "off",
    // With exactOptionalPropertyTypes, which Effect UI requires, `...(x === undefined ? {} : { x })`
    // is how an expression leaves an optional key out, as Effect and Effect UI write it.
    "quality/no-conditional-empty-object-spread": "off",
    // Braces around a body that spans lines; a one-line `if (done) return` reads better without.
    curly: ["error", "multi-line"],
    "vitest/no-standalone-expect": ["error", { additionalTestBlockFunctions: testBlocks }],
    // Off: it can't see into @effect/vitest's curried `it.effect.skipIf(cond)(…)`, how every GPU and
    // Skia test is written, nor into helpers that hold the expects. Every test it flagged asserts.
    "vitest/expect-expect": "off",
  },
  overrides: [
    {
      // The rule doesn't read types, so it takes a pixel source's Drawer.fill(canvas, params) for
      // Array#fill with a shared object; these files call only that fill.
      files: ["packages/core/src/render/svg.ts", "tests/**"],
      rules: { "unicorn/no-array-fill-with-reference-type": "off" },
    },
    {
      // The native addons' methods can only be checked to be functions, so they're called untyped, and
      // what each returns is unknown until it's decoded with Schema, right there. A typed signature would
      // be a guard claiming more than it checks.
      files: ["packages/core/src/internal/gpu.ts", "packages/skia/src/index.ts"],
      rules: { "quality/no-reflect-apply": "off", "quality/no-unknown-returns": "off" },
    },
    {
      // The Effect UI adapter speaks Effect UI's untyped side: an element's props are a
      // Record<string, unknown>, a builder's `children` implementation returns unknown as Effect UI's
      // own do, and a component's defect is any value. It assembles scene nodes that Scene.decode checks.
      files: ["packages/core/src/effect-ui/**"],
      rules: {
        "quality/no-object-parameters": "off",
        "quality/no-unknown-returns": "off",
        "quality/no-unsafe-dictionary-type": "off",
      },
    },
  ],
})
