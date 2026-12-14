// PCG's hash of one word (Jarzynski and Olano, "Hash Functions for GPU Rendering", 2020).
fn filmHash(value: u32) -> u32 {
  let state = value * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
// A number from 0 up to 1 for an element and a seed: the same for the same two on every run,
// unrelated between neighbours. Draw a second number with another seed.
fn random(index: u32, seed: u32) -> f32 {
  return f32(filmHash(index ^ filmHash(seed)) >> 8u) / 16777216.0;
}
