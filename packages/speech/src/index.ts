/**
 * ElevenLabs' voices, to cast a film's voice with as `Speech.model` casts a local one:
 * `ElevenLabs.voice("voice-id", { model: "eleven_v3", language: "es" })`. It acts an intensity, and
 * keeps each take in corte's cache, so a line is paid for once; new lines need `ELEVENLABS_API_KEY`.
 *
 * @category authoring
 */
export * as ElevenLabs from "./eleven-labs.ts"
/**
 * A film's voices and what says their lines: `Speech.Voice`, a role; `Speech.model`, a model that
 * runs on this machine; and `Speech.cached`, an engine of your own whose takes corte keeps.
 *
 * @category authoring
 */
export * as Speech from "./speech.ts"
