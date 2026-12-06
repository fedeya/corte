// wawoff2 ships no types. Its decompressor takes a WOFF2 file's bytes and resolves with the font's
// TrueType or OpenType bytes, or rejects when they aren't a WOFF2 it can read.
declare module "wawoff2/decompress.js" {
  const decompress: (buffer: Uint8Array) => Promise<Uint8Array>
  export default decompress
}
