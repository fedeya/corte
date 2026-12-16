import cloudflare from "@cloudflare/oxlint-config"
import { strict as effectLanguageService } from "@effect/tsgo/oxlint-presets"
import { defineConfig, type DummyRuleMap } from "oxlint"

// Three layers, each over the one before, all as errors. Run with `bun run lint`, which starts
// Oxlint through `effect-tsgo` so the language service's rules and the type-aware ones run on the
// Effect-patched tsrs.
//
// 1. Cloudflare's preset, on nkzw's: type-aware rules against unsafe types and floating promises,
//    and Effect's language service, through @effect/tsgo's strict preset.
// 2. Effect's own settings, as Effect and Effect UI lint themselves (effect-smol's
//    packages/tools/oxc/oxlintrc.json): the rules it tunes, and the ones it turns off because they
//    fight how Effect code is written. Not its categories, which start its config from nothing where
//    this one starts from Cloudflare's, nor its own rules, @effect/oxc, which aren't published.
// 3. This repo's: the type-safety rules Effect turns off that corte keeps, and where a rule can't
//    read corte.

/** Effect's rules, as effect-smol writes them, without its unpublished `effect/*` ones. */
const effectRules = {
  // Import rules
  "typescript/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
  "typescript/no-import-type-side-effects": "error",
  "import/no-duplicates": "error",
  "import/no-self-import": "error",
  "import/no-empty-named-blocks": "error",
  // TypeScript cleanup
  "typescript/no-unnecessary-type-assertion": "error",
  "typescript/no-unnecessary-type-constraint": "error",
  "typescript/no-useless-empty-export": "error",
  // Code quality
  "eslint/no-console": "error",
  "eslint/no-var": "error",
  "eslint/no-useless-constructor": "error",
  "unicorn/no-abusive-eslint-disable": "error",
  "eslint/no-unneeded-ternary": "error",
  "eslint/no-useless-concat": "error",
  "oxc/misrefactored-assign-op": "error",
  // Unicorn
  "unicorn/prefer-array-flat-map": "error",
  "unicorn/no-accessor-recursion": "error",
  "oxc/no-map-spread": "off",
  "eslint/object-shorthand": "off",
  "eslint/no-shadow": "off",
  "eslint/no-unused-vars": "off",
  "eslint/require-yield": "off",
  "eslint/no-fallthrough": "off",
  "eslint/no-await-in-loop": "off",
  "unicorn/no-new-array": "off",
  "unicorn/consistent-function-scoping": "off",
  "unicorn/no-array-sort": "off",
  "unicorn/no-array-reverse": "off",
  "unicorn/require-post-message-target-origin": "off",
  "unicorn/prefer-add-event-listener": "off",
  "unicorn/prefer-set-has": "off",
  "typescript/no-explicit-any": "off",
  "typescript/no-empty-interface": "off",
  "typescript/ban-ts-comment": "off",
  "typescript/no-namespace": "off",
  "typescript/no-non-null-assertion": "off",
  "typescript/no-dynamic-delete": "off",
  "typescript/no-invalid-void-type": "off",
  "typescript/no-unsafe-function-type": "off",
  "typescript/unified-signatures": "off",
  "typescript/no-empty-object-type": "off",
  "typescript/no-confusing-non-null-assertion": "off",
  "typescript/array-type": ["error", { default: "generic", readonly: "generic" }],
  "typescript/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
  // Effect writes `import { type A, b }`; it doesn't make type specifiers stand apart.
  "import/consistent-type-specifier-style": "off",
} satisfies DummyRuleMap

// @effect/vitest registers tests as `it.effect(...)`, `it.live(...)` and their modifiers. Test
// rules only know plain `it` and `test`, so list every form that takes a test body.
const modifiers = ["", ".skip", ".only", ".fails", ".skipIf", ".runIf", ".each", ".prop"]
const testBlocks = [
  ...["it.effect", "it.live"].flatMap((tester) => modifiers.map((modifier) => `${tester}${modifier}`)),
  "it.prop",
]

export default defineConfig({
  extends: [cloudflare, effectLanguageService],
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
    "target/**",
  ],
  rules: {
    ...effectRules,
    // Keep module initialization independent of import order. Type-only imports are erased.
    "import/no-cycle": "error",
    // Effect turns these off for its own internals; corte keeps them, as an agent's most common
    // shortcuts past the type checker. Where one has to give, a comment on the line says why.
    "typescript/no-explicit-any": "error",
    "typescript/no-non-null-assertion": "error",
    "typescript/ban-ts-comment": "error",
    "typescript/no-unsafe-function-type": "error",
    "typescript/no-empty-object-type": "error",
    // Library code imports Effect's modules whole, from their own paths, as Effect's packages do:
    // `import * as Effect from "effect/Effect"`. tsconfig.json names the packages and the files.
    "effecttsgo/prefer-namespace-import": "error",
    // Every public module of corte is a namespace (`corte-video/Scene`, `Scene.rect`), as in Effect, and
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
      // As Effect: tests, examples, benchmarks and scripts may log.
      files: ["tests/**", "packages/*/test/**", "examples/**", "benchmarks/**", "scripts/**", "skills/**"],
      rules: { "eslint/no-console": "off" },
    },
    {
      // The rule doesn't read types, so it takes a pixel source's Drawer.fill(canvas, params) for
      // Array#fill with a shared object; these files call only that fill.
      files: ["packages/core/src/render/layers.ts", "tests/**", "packages/*/test/**"],
      rules: { "unicorn/no-array-fill-with-reference-type": "off" },
    },
    {
      // The native addons' methods can only be checked to be functions, so they're called untyped, and
      // what each returns is unknown until it's decoded with Schema, right there. A typed signature would
      // be a guard claiming more than it checks.
      files: [
        "packages/space/src/engine/gpu.ts",
        "packages/assets/src/svg.ts",
        "packages/assets/src/lottie.ts",
        "packages/core/src/render/encoding/yuv.ts",
        "packages/skia/src/index.ts",
      ],
      rules: { "quality/no-reflect-apply": "off", "quality/no-unknown-returns": "off" },
    },
    {
      // The Scene IR and the renderers that draw it stay independent of Effect UI, as AGENTS.md says:
      // only the adapter in effect-ui/ talks to it.
      files: [
        "packages/core/src/scene.ts",
        "packages/space/src/engine/**",
        "packages/core/src/{assets,audio,internal,layout,pixels,render,scene,space,speech,text,time}/**",
      ],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["effect/ui", "effect/ui/*", "**/effect-ui/**"],
                message: "Keep Effect UI in the adapter so the engine can process a scene independently",
              },
            ],
          },
        ],
      },
    },
    {
      // The docs site's build and scripts use Effect's platform services, as AGENTS.md asks: files,
      // paths and processes through FileSystem, Path and ChildProcessSpawner, with the Bun layers.
      files: ["apps/docs/**"],
      rules: {
        "eslint/no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["node:*", "fs", "fs/*", "path", "os", "child_process", "util"],
                message:
                  "Use Effect's platform services: FileSystem, Path and ChildProcessSpawner, provided by @effect/platform-bun's layers",
              },
            ],
          },
        ],
      },
    },
    {
      // A decoder is where a value of any shape gets its type: its parsers take one and give the
      // schema's, as Schema's own do, and its test compares what two decoders make of any value.
      files: ["packages/core/src/internal/quick.ts", "packages/core/test/quick.test.ts"],
      rules: { "quality/no-unknown-returns": "off", "quality/no-unsafe-dictionary-type": "off" },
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
