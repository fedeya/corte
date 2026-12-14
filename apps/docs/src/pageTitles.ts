import { Competitor, SiteRoute } from "./routes.ts"

export const engineNames = { remotion: "Remotion", hyperframes: "HyperFrames" } satisfies Record<Competitor, string>
export const comparisonTitle = (engine: Competitor) => `corte vs ${engineNames[engine]}`
export const comparisonLinks = Competitor.literals.map((engine) => ({
  label: comparisonTitle(engine),
  href: SiteRoute.print(SiteRoute.Compare({ params: { engine } })),
}))

export const featuresTitle = "Features"
export const agentsTitle = "For agents"
export const referenceTitle = (name: string) => `${name} API`
