/**
 * ElevenLabs' voices, to cast a film's voice with as `Speech.model` casts a local one:
 * `ElevenLabs.voice("voice-id", { model: "eleven_v3", language: "es" })`. It acts an intensity, and
 * with v3 or v4 a line's direction, and keeps each take in corte's cache, so a line is paid for once;
 * new lines need `ELEVENLABS_API_KEY`.
 *
 * @category authoring
 */
export * as ElevenLabs from "./eleven-labs.ts"
/**
 * Synthesize and cache takes with local or hosted voices and transcribe speech with Whisper.
 *
 * @category authoring
 */
export * as Speech from "./speech.ts"
