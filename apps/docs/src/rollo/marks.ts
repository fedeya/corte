import type { Slow, Stretch } from "./cinema.ts"

// Where the reel the home page turns goes dark, goes silent, ends, slows down and settles: each a
// second of one of its six films (reel.ts).

/**
 * Where the band turns to its other face, under Clac's, in seconds of each film: a flash at first,
 * longer each time, till the mask is off.
 */
export const darks: ReadonlyArray<Stretch> = [
  { part: 1, from: 5, to: 5.17 },
  { part: 1, from: 9.5, to: 11 },
  { part: 2, from: 13, to: 16 },
  { part: 3, from: 8.1, to: 9 },
  { part: 3, from: 12, to: 14 },
  { part: 4, from: 18.2, to: 20 },
  { part: 5, from: 1, to: 1.09 },
  { part: 5, from: 9, to: 11 },
]
/** Where it stops dead: the last cut. */
export const silences: ReadonlyArray<Stretch> = [{ part: 5, from: 11, to: 13 }]
/** The last card, "THAT'S A CUT.", where the page asks the reader in. */
export const end = { part: 5, from: 12.5 }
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
  // The wave the machine can't see, and the dark close-up.
  { part: 2, from: 13, to: 14.5, by: 2 },
  // The leap and the snap.
  { part: 3, from: 7, to: 8.2, by: 4 },
  // And Clac, rubbing its gloves.
  { part: 3, from: 8.2, to: 9, by: 2 },
  // Round to Clac's back, and the horror.
  { part: 4, from: 5.5, to: 7.6, by: 2 },
  // The iris, the lunge, the snap.
  { part: 5, from: 9.5, to: 11.5, by: 4 },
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
  { part: 2, at: 3 },
  { part: 2, at: 5 },
  { part: 2, at: 12.25 },
  { part: 2, at: 16 },
  { part: 3, at: 10.5 },
  { part: 3, at: 14 },
  { part: 4, at: 13.75 },
  { part: 4, at: 15.75 },
  { part: 4, at: 17.4 },
  { part: 5, at: 3 },
  { part: 5, at: 6 },
  { part: 5, at: 8 },
  { part: 5, at: 14 },
]
