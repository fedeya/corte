/**
 * A catalog of sound effects, as `GoogleFonts` is of fonts: `Foley.whoosh()`, `Foley.impact()`,
 * `Foley.kaching({ strikes: 1 })`, …, each made with `Sound.make` from corte's public API, so any of
 * them can be copied out and changed. Play one with `Sound.play`.
 *
 * @category kit
 */
export * as Foley from "./foley.ts"
/**
 * A catalog of what a sound or a line goes through, as `Foley` is of effects: `Futz.telephone()`,
 * `Futz.hall()`, `Futz.monster({ semitones: -9 })`, …, each a chain of `Mix` filters for `filters`,
 * so any of them can be copied out and changed, and two put in a row. Wrap a timeline in
 * `Futz.underDialogue()` to lower its music and ambience under speech.
 *
 * @category kit
 */
export * as Futz from "./futz.ts"
/**
 * A catalog of how a picture looks, as `Futz` is of what a sound goes through: `Look.grain(h.reads.time)`,
 * `Look.chalk()`, `Look.boil(h.reads.time)`, `Look.sepia()`, …, each a chain of `Pixels.FilterCall`s for
 * a layer's `filters`, so any of them can be copied out and changed, and two put in a row.
 *
 * @category kit
 */
export * as Look from "./look.ts"
/**
 * Editable secondary motion and contact. `Gesture.chain` carries a gust or a moving pin down
 * a scarf, ribbon or lock of hair. `Gesture.touch` lands a fingertip on a key,
 * holds it there while the key goes down and comes back, and lifts it over to the next, or steps a
 * foot from the floor onto a platform. The touch says where the tip holds and how hard it pushes, for
 * `Kinematics.reach3D` to hold it there.
 *
 * @category kit
 */
export * as Gesture from "./gesture.ts"
/**
 * Editable 3D materials built with Space shaders, including `Material.shadowCatcher()`.
 *
 * @category kit
 */
export * as Material from "./material.ts"
/**
 * Editable titles and captions. Raise words or lines, type a message or light up a lyric
 * in time with the music. Move shared letters between titles or turn a word into a shape.
 *
 * @category kit
 */
export * as Typography from "./typography.ts"
