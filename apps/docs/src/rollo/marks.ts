import type { Slow, Stretch } from "./cinema.ts"

// Where the reel the home page turns goes dark, goes silent, ends, slows down and settles: each a
// second of one of its three films (reel.ts).

/**
 * Where the band turns to its other face, under Clac's, in seconds of each film: a flash at first,
 * then the card the glove has edited, then the iris, till the mask is off.
 */
export const darks: ReadonlyArray<Stretch> = [
  { part: 1, from: 5, to: 5.17 },
  { part: 1, from: 9.5, to: 11 },
  { part: 2, from: 7, to: 9 },
]
/** Where it stops dead: the last cut. */
export const silences: ReadonlyArray<Stretch> = [{ part: 2, from: 9, to: 11 }]
/** The last card, "THAT'S A CUT.", where the page asks the reader in. */
export const end = { part: 2, from: 10.5 }
/** The gags that pass in a few frames, which a quick scroll would skip: it slows down through them. */
export const slows: ReadonlyArray<Slow> = [
  // The glove steals the 3.
  { part: 0, from: 2.3, to: 3.4, by: 3 },
  // ¡Corten!, the clap, the splice: the director is gone, and his beret falls.
  { part: 1, from: 1.3, to: 3.2, by: 5 },
  // Clac's other face, four frames.
  { part: 1, from: 4.8, to: 5.4, by: 6 },
  // The glove, twice, taking a word off the card each time.
  { part: 1, from: 6.8, to: 7.8, by: 2 },
  { part: 1, from: 8.3, to: 9.3, by: 2 },
  // The iris, the lunge, the snap.
  { part: 2, from: 7.5, to: 9.5, by: 4 },
]
/**
 * The cards to read, and the chalkboard: the page settles on one when the reader stops near it, so
 * a card is never left half-scrolled. Each is a second of one film, about the middle of its card.
 */
export const cards: ReadonlyArray<{ readonly part: number; readonly at: number }> = [
  { part: 0, at: 5 },
  { part: 0, at: 7.2 },
  { part: 1, at: 6.5 },
  { part: 1, at: 10.2 },
  { part: 2, at: 1 },
  { part: 2, at: 3.5 },
  { part: 2, at: 6 },
  { part: 2, at: 12 },
]
