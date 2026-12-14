// One field of a simulation's state, copied out of the interleaved state into a column of its own,
// as bits: what the read wrote is what the column holds, -0 and NaN included.
struct Unpack {
  count: u32,
  grid: u32,
  stride: u32,
  offset: u32,
  size: u32,
  unused0: u32,
  unused1: u32,
  unused2: u32,
}
@group(0) @binding(0) var<uniform> field: Unpack;
@group(0) @binding(1) var<storage, read> state: array<u32>;
@group(0) @binding(2) var<storage, read_write> column: array<u32>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) id: vec3u) {
  let index = id.x + id.y * field.grid;
  if (index >= field.count) { return; }
  for (var k = 0u; k < field.size; k++) {
    column[index * field.size + k] = state[index * field.stride + field.offset + k];
  }
}
