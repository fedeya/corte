interface ImportMetaEnv {
  /** Where the site is served, such as `https://corte.example`: `vite.config.ts` defines it. */
  readonly SITE_URL: string
}

// The modules `content.ts` builds. What they hold is decoded where it's read.

declare module "virtual:corte-docs/guides" {
  export const versions: unknown
  export const load: Readonly<Record<string, () => Promise<{ readonly default: unknown }>>>
}

declare module "virtual:corte-docs/reference" {
  export const versions: unknown
  export const load: Readonly<Record<string, () => Promise<{ readonly default: unknown }>>>
}

declare module "virtual:corte-docs/features" {
  const features: unknown
  export default features
}

declare module "virtual:corte-docs/snippets" {
  const highlights: unknown
  export default highlights
}
