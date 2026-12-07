// The name npm knows corte by, which a project installs and imports from. `corte` on npm has been
// asked for and not granted, so for now corte is `corte-video`: `bun add corte-video`, and
// `import { Movie } from "corte-video"`. Its command is `corte` whatever the package is called.
// What the code prints, the CLI's hints and the docs site's install and import lines, reads the name
// here; prose, examples and TSDoc spell it out, so renaming it is this line and a search for
// corte-video. tests/package-name.test.ts checks it is packages/corte/package.json's name.

/** The package a project installs and imports corte from. */
export const packageName = "corte-video"
