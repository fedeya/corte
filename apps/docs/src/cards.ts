// Where each page's card is served, the picture a link to it unfurls as: og/cards.ts renders them
// into public/, and the pages point at them.

/** The home's card. */
export const homeCard = "/og/home.jpg"

/** The Features page's card. */
export const featuresCard = "/og/features.jpg"

/** The For agents page's card. */
export const agentsCard = "/og/features/agents.jpg"

/** The Examples page's card. */
export const examplesCard = "/og/features/examples.jpg"

/** A guide's card, by the guide's slug. */
export const guideCard = (slug: string) => `/og/docs/${slug}.jpg`

/** A module's card, by its slug in the API reference. */
export const moduleCard = (slug: string) => `/og/api/${slug}.jpg`
