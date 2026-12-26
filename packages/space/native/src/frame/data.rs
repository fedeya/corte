//! What a program reads by position: grids of numbers, read between cells at a point of their box
//! or a cell at a time; grids of one shape read by index; lists, read an entry at a time; and
//! pictures. Every program kind reads them the same way, so the WGSL that reads them is made here
//! once, for materials, effects, computes and simulations.
//!
//! A call's values are one buffer of vec4s: the program's own values first, then three vec4s of
//! each input's header from `base` on, then the headers of each grid of every grids input, then
//! the inputs' numbers. A grid's header holds where its numbers start and its cells on each axis;
//! the low corner of its box and how its edges read; the high corner of its box. A list's holds
//! where its numbers start and how many entries it has. A grids input's holds where the headers of
//! its grids start, in vec4s, and how many there are. A picture's holds how its edges read.
//! Numbers run x fastest, then y, then z, `size` floats a cell. Whole numbers are held by their
//! bits, exact however many floats come before.

use serde::Deserialize;
use std::fmt::Write;

/// vec4s each input's header takes.
pub(crate) const HEADER: usize = 3;

/// How a grid reads past its edges, as a header's low corner's w holds it: held at 0.
pub(crate) const EDGE_REPEAT: f32 = 1.0;
pub(crate) const EDGE_ZERO: f32 = 2.0;

/// An input a program reads by position, as a definition declares it.
#[derive(Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Input {
    /// How it reads past its edges comes with each call, as a picture's does.
    Grid {
        name: String,
        dimensions: usize,
        size: usize,
        #[allow(dead_code)]
        edge: String,
    },
    Grids {
        name: String,
        dimensions: usize,
        size: usize,
        #[allow(dead_code)]
        edge: String,
    },
    List { name: String, size: usize },
    /// Its texture holds linear light or stored channels as the picture was uploaded; how it reads
    /// past its edges comes with each call.
    Picture {
        name: String,
        #[allow(dead_code)]
        read: String,
        #[allow(dead_code)]
        edge: String,
    },
}

impl Input {
    pub(crate) fn name(&self) -> &str {
        match self {
            Input::Grid { name, .. } | Input::Grids { name, .. } | Input::List { name, .. } | Input::Picture { name, .. } => name,
        }
    }

    /// Floats an entry or a cell takes: a picture's texel is four.
    pub(crate) fn size(&self) -> usize {
        match self {
            Input::Grid { size, .. } | Input::Grids { size, .. } | Input::List { size, .. } => *size,
            Input::Picture { .. } => 4,
        }
    }

    /// Whether it binds a texture of its own: a picture.
    pub(crate) fn pictured(&self) -> bool {
        matches!(self, Input::Picture { .. })
    }

    /// Whether a read can go past its end and count: a list, or grids read by index.
    pub(crate) fn counted(&self) -> bool {
        matches!(self, Input::List { .. } | Input::Grids { .. })
    }
}

/// How the WGSL made here reaches what it reads.
pub(crate) struct Reach<'a> {
    /// The buffer of vec4s the call's values are in.
    pub(crate) values: &'a str,
    /// The first vec4 of the inputs' headers, a WGSL `u32` expression: a call's values can put
    /// them after a part of its own whose length varies, as a simulation's table of steps.
    pub(crate) base: &'a str,
    /// For each picture input, in order: its texture and its sampler, which the caller binds.
    pub(crate) pictures: &'a [(String, String)],
    /// Whether a picture is read at its finest level: in a vertex, a compute or a simulation, where
    /// there are no derivatives.
    pub(crate) level: bool,
    /// What counts a read past an end, given the input's index, or none where nothing can be
    /// counted (a vertex block).
    pub(crate) miss: Option<&'a dyn Fn(usize) -> String>,
}

fn ty(size: usize) -> &'static str {
    ["f32", "vec2f", "vec3f", "vec4f"][size.clamp(1, 4) - 1]
}

fn components(size: usize, read: impl Fn(usize) -> String) -> String {
    let parts: Vec<String> = (0..size).map(read).collect();
    format!("{}({})", ty(size), parts.join(", "))
}

/// Whether `inputs` hold what a program can read: sizes and dimensions it can make.
pub(crate) fn issue(inputs: &[Input]) -> Option<String> {
    for input in inputs {
        let name = input.name();
        if !(1..=4).contains(&input.size()) {
            return Some(format!("{name} takes 1 to 4 floats an entry, not {}", input.size()));
        }
        if let Input::Grid { dimensions, .. } | Input::Grids { dimensions, .. } = input
            && !(1..=3).contains(dimensions)
        {
            return Some(format!("{name} is a grid of 1, 2 or 3 dimensions, not {dimensions}"));
        }
    }
    None
}

/// The WGSL that reads `inputs`: for a grid, `sample_`, `load_` and `cells_`; for grids,
/// `sample_` and `load_` by index and `count_`; for a list, `load_` and `count_`; for a picture, `sample_`,
/// `load_` and `cells_`.
pub(crate) fn source(inputs: &[Input], reach: &Reach<'_>) -> String {
    let Reach { values, base, pictures, level, miss } = reach;
    let mut out = String::new();
    if inputs.is_empty() {
        return out;
    }
    // A float of the values, by its index among all their floats, and a header's vec4 as whole numbers.
    writeln!(
        out,
        "fn filmNumber(i: u32) -> f32 {{ return {values}[i >> 2u][i & 3u]; }}
fn filmWhole(at: u32) -> vec4u {{ return bitcast<vec4u>({values}[at]); }}
// A cell past a grid's edges, held, repeated, or (at -1) none, for a zero.
fn filmEdge(cell: vec3i, n: vec3i, edge: f32) -> vec3i {{
  if (edge == {EDGE_REPEAT:.1}) {{ return ((cell % n) + n) % n; }}
  if (edge == {EDGE_ZERO:.1} && (any(cell < vec3i(0)) || any(cell >= n))) {{ return vec3i(-1); }}
  return clamp(cell, vec3i(0), n - 1);
}}"
    )
    .unwrap();
    let mut pictured = pictures.iter();
    for (k, input) in inputs.iter().enumerate() {
        // The input's header, by its first vec4.
        let at = format!("({base} + {}u)", k * HEADER);
        let name = input.name();
        let size = input.size();
        let t = ty(size);
        let past = miss.map(|count| count(k)).unwrap_or_default();
        match input {
            Input::List { .. } => {
                let numbers = components(size, |c| format!("filmNumber(start + {c}u)"));
                writeln!(
                    out,
                    "fn count_{name}() -> u32 {{ return filmWhole{at}.y; }}
fn load_{name}(i: u32) -> {t} {{
  let h = filmWhole{at};
  if (i >= h.y) {{ {past} return {t}(0.0); }}
  let start = h.x + i * {size}u;
  return {numbers};
}}"
                )
                .unwrap();
            }
            Input::Grid { dimensions, .. } | Input::Grids { dimensions, .. } => {
                let d = *dimensions;
                let (coord, cell) = [("f32", "u32"), ("vec2f", "vec2u"), ("vec3f", "vec3u")][d - 1];
                // Coordinates padded to three axes: an unused axis is the middle of its one cell.
                let pad_f = ["vec3f(p, 0.5, 0.5)", "vec3f(p, 0.5)", "p"][d - 1];
                let pad_i = ["vec3i(i32(cell), 0, 0)", "vec3i(vec2i(cell), 0)", "vec3i(cell)"][d - 1];
                let count = ["h.y", "h.yz", "h.yzw"][d - 1];
                let numbers = components(size, |c| format!("filmNumber(start + {c}u)"));
                // A grid's reads, from the vec4 its header starts at.
                writeln!(
                    out,
                    "fn filmCell_{name}(g: u32, cell: vec3i) -> {t} {{
  let h = filmWhole(g);
  let n = max(vec3i(h.yzw), vec3i(1));
  let c = filmEdge(cell, n, {values}[g + 1u].w);
  if (c.x < 0) {{ return {t}(0.0); }}
  let start = h.x + (u32(c.x) + u32(n.x) * (u32(c.y) + u32(n.y) * u32(c.z))) * {size}u;
  return {numbers};
}}
fn filmNumbers_{name}(g: u32, p: vec3f) -> {t} {{
  let low = {values}[g + 1u];
  let high = {values}[g + 2u];
  let n = vec3f(max(vec3i(filmWhole(g).yzw), vec3i(1)));
  // Each number holds at the middle of its cell.
  let at = (p - low.xyz) / (high.xyz - low.xyz) * n - 0.5;
  let c = vec3i(floor(at));
  let f = at - floor(at);
  let x0 = mix(filmCell_{name}(g, c), filmCell_{name}(g, c + vec3i(1, 0, 0)), f.x);
  let x1 = mix(filmCell_{name}(g, c + vec3i(0, 1, 0)), filmCell_{name}(g, c + vec3i(1, 1, 0)), f.x);
  let x2 = mix(filmCell_{name}(g, c + vec3i(0, 0, 1)), filmCell_{name}(g, c + vec3i(1, 0, 1)), f.x);
  let x3 = mix(filmCell_{name}(g, c + vec3i(0, 1, 1)), filmCell_{name}(g, c + vec3i(1, 1, 1)), f.x);
  return mix(mix(x0, x1, f.y), mix(x2, x3, f.y), f.z);
}}"
                )
                .unwrap();
                if matches!(input, Input::Grid { .. }) {
                    writeln!(
                        out,
                        "fn sample_{name}(p: {coord}) -> {t} {{ return filmNumbers_{name}({at}, {pad_f}); }}
fn load_{name}(cell: {cell}) -> {t} {{ return filmCell_{name}({at}, {pad_i}); }}
fn cells_{name}() -> {cell} {{ let h = filmWhole{at}; return {count}; }}"
                    )
                    .unwrap();
                } else {
                    writeln!(
                        out,
                        "fn count_{name}() -> u32 {{ return filmWhole{at}.y; }}
fn sample_{name}(i: u32, p: {coord}) -> {t} {{
  let h = filmWhole{at};
  if (i >= h.y) {{ {past} return {t}(0.0); }}
  return filmNumbers_{name}(h.x + i * {HEADER}u, {pad_f});
}}
fn load_{name}(i: u32, cell: {cell}) -> {t} {{
  let h = filmWhole{at};
  if (i >= h.y) {{ {past} return {t}(0.0); }}
  return filmCell_{name}(h.x + i * {HEADER}u, {pad_i});
}}"
                    )
                    .unwrap();
                }
            }
            Input::Picture { .. } => {
                let Some((map, sampler)) = pictured.next() else { continue };
                let read = if *level { format!("textureSampleLevel({map}, {sampler}, at, 0.0)") } else { format!("textureSample({map}, {sampler}, at)") };
                writeln!(
                    out,
                    "fn sample_{name}(uv: vec2f) -> vec4f {{
  let edge = {values}[{at} + 1u].w;
  // A picture's edges, as a grid's: held, repeated or zero, whatever its sampler does.
  let half = 0.5 / vec2f(textureDimensions({map}));
  let at = select(clamp(uv, half, 1.0 - half), fract(uv), edge == {EDGE_REPEAT:.1});
  // The texture is sampled where every pixel does, and the edge picks what to keep.
  let drawn = {read};
  let outside = edge == {EDGE_ZERO:.1} && (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)));
  return select(drawn, vec4f(0.0), outside);
}}
fn load_{name}(texel: vec2u) -> vec4f {{
  let n = vec3i(vec2i(textureDimensions({map})), 1);
  let c = filmEdge(vec3i(vec2i(texel), 0), n, {values}[{at} + 1u].w);
  if (c.x < 0) {{ return vec4f(0.0); }}
  return textureLoad({map}, c.xy, 0);
}}
fn cells_{name}() -> vec2u {{ return textureDimensions({map}); }}"
                )
                .unwrap();
            }
        }
    }
    out
}

/// Where a call's inputs go among its values: the floats of their headers, which follow the
/// call's own values, and for each column read, where its numbers start among the values, in
/// floats, and how many there are. The numbers follow the headers, each column's on a whole vec4.
pub(crate) struct Packed {
    pub(crate) headers: Vec<f32>,
    pub(crate) copies: Vec<(u32, u64, u64)>,
    /// Floats the values take in all.
    pub(crate) floats: u64,
}

/// Packs `given` for `inputs`, after `first` floats of the call's own, or says what disagrees,
/// naming `program`. `pictures` is how many pictures the call gives; `floats` gives the floats a
/// column holds.
pub(crate) fn pack(program: &str, inputs: &[Input], given: &[crate::world::DataCall], first: u64, pictures: usize, floats: impl Fn(u32) -> napi::Result<u64>) -> napi::Result<Packed> {
    use crate::failure;
    if given.len() != inputs.len() {
        return Err(failure(format!("{program}: the call gives {} inputs and its program reads {}", given.len(), inputs.len())));
    }
    let bits = |n: u64| f32::from_bits(n as u32);
    // The grids of every grids input have headers of their own, after the inputs' headers.
    let grids: usize = given.iter().map(|call| call.parts.len()).sum();
    let mut table = (first / 4) as usize + inputs.len() * HEADER;
    let mut headers = Vec::with_capacity((inputs.len() + grids) * HEADER * 4);
    let mut tables = Vec::with_capacity(grids * HEADER * 4);
    let mut copies = Vec::new();
    let mut at = first + ((inputs.len() + grids) * HEADER * 4) as u64;
    let mut pictured = 0;
    // A grid's or a list's numbers: copied in after what's there, and where they start.
    let mut numbers = |name: &str, column: i32, entries: u64, size: usize| -> napi::Result<u64> {
        let Ok(column) = u32::try_from(column) else {
            return Err(failure(format!("{program}: {name} reads numbers, and is given none")));
        };
        // An empty list reads nothing: its column is a placeholder.
        if entries == 0 {
            return Ok(0);
        }
        let held = floats(column)?;
        let wanted = entries * size as u64;
        if held != wanted {
            return Err(failure(format!("{program}: {name} reads {wanted} floats, and its column holds {held}")));
        }
        let start = at;
        copies.push((column, at, wanted));
        at += wanted.div_ceil(4) * 4;
        Ok(start)
    };
    let grid = |out: &mut Vec<f32>, start: u64, call: &crate::world::DataCall| {
        let [x, y, z] = call.cells;
        out.extend([bits(start), bits(u64::from(x)), bits(u64::from(y)), bits(u64::from(z))]);
        out.extend([call.low[0], call.low[1], call.low[2], call.edge as f32]);
        out.extend([call.high[0], call.high[1], call.high[2], 0.0]);
    };
    for (input, call) in inputs.iter().zip(given) {
        let name = input.name();
        if call.edge > 2 {
            return Err(failure(format!("{program}: {name} reads past its edges in a way corte doesn't know ({})", call.edge)));
        }
        let entries: u64 = call.cells.iter().map(|&n| u64::from(n)).product();
        match input {
            Input::Picture { .. } => {
                if call.column >= 0 {
                    return Err(failure(format!("{program}: {name} reads a picture, and is given numbers")));
                }
                pictured += 1;
                headers.extend([0.0; 4]);
                headers.extend([0.0, 0.0, 0.0, call.edge as f32]);
                headers.extend([0.0; 4]);
            }
            Input::List { size, .. } => {
                let start = numbers(name, call.column, entries, *size)?;
                headers.extend([bits(start), bits(u64::from(call.cells[0])), 0.0, 0.0]);
                headers.extend([0.0; 8]);
            }
            Input::Grid { size, .. } => {
                let start = numbers(name, call.column, entries, *size)?;
                grid(&mut headers, start, call);
            }
            Input::Grids { size, .. } => {
                headers.extend([bits(table as u64), bits(call.parts.len() as u64), 0.0, 0.0]);
                headers.extend([0.0; 8]);
                for part in &call.parts {
                    let cells: u64 = part.cells.iter().map(|&n| u64::from(n)).product();
                    let start = numbers(name, part.column, cells, *size)?;
                    grid(&mut tables, start, part);
                    table += HEADER;
                }
            }
        }
    }
    headers.extend(tables);
    if at > u64::from(u32::MAX) {
        return Err(failure(format!("{program}: its inputs hold more numbers than a program can read")));
    }
    if pictured != pictures {
        return Err(failure(format!("{program}: the call gives {pictures} pictures for {pictured} pictures it reads")));
    }
    Ok(Packed { headers, copies, floats: at })
}

/// The names corte gives a program's code for its inputs, which nothing else may take.
pub(crate) const PREFIXES: [&str; 4] = ["sample_", "load_", "cells_", "count_"];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::DataCall;
    use wgpu::naga;

    fn validate(source: &str) {
        let module = naga::front::wgsl::parse_str(source).unwrap_or_else(|error| panic!("{}\n{source}", error.emit_to_string(source)));
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .unwrap_or_else(|error| panic!("{}\n{source}", error.emit_to_string(source)));
    }

    fn inputs() -> Vec<Input> {
        vec![
            Input::Grid { name: "field".into(), dimensions: 3, size: 1, edge: "clamp".into() },
            Input::Grid { name: "line".into(), dimensions: 1, size: 3, edge: "clamp".into() },
            Input::Picture { name: "photo".into(), read: "color".into(), edge: "clamp".into() },
            Input::List { name: "path".into(), size: 4 },
            Input::Grids { name: "boats".into(), dimensions: 2, size: 2, edge: "clamp".into() },
        ]
    }

    #[test]
    fn reads_every_kind_in_a_compute_program() {
        let pictures = [("filmPicture0".to_owned(), "filmPictureSampler0".to_owned())];
        let miss = |k: usize| format!("atomicAdd(&filmStatus[{k}], 1u);");
        let reach = Reach { values: "filmValues", base: "2u", pictures: &pictures, level: true, miss: Some(&miss) };
        let mut source = String::from(
            "@group(0) @binding(0) var<storage, read> filmValues: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> filmStatus: array<atomic<u32>>;
@group(0) @binding(2) var filmPicture0: texture_2d<f32>;
@group(0) @binding(3) var filmPictureSampler0: sampler;
",
        );
        source.push_str(&super::source(&inputs(), &reach));
        source.push_str(
            "@compute @workgroup_size(1) fn main() {
  let a = sample_field(vec3f(0.5)) + load_field(vec3u(1u)) + f32(cells_field().x);
  let b = sample_line(0.25) + load_line(2u) + vec3f(f32(cells_line()));
  let c = sample_photo(vec2f(0.5)) + load_photo(vec2u(0u)) + vec4f(vec2f(cells_photo()), 0.0, 0.0);
  let d = load_path(count_path() - 1u);
  let e = sample_boats(count_boats() - 1u, vec2f(0.5)) + load_boats(0u, vec2u(1u));
}
",
        );
        validate(&source);
    }

    #[test]
    fn reads_a_picture_with_derivatives_in_a_fragment_block() {
        let pictures = [("filmMap1".to_owned(), "filmSampler1".to_owned())];
        let reach = Reach { values: "filmValues", base: "0u", pictures: &pictures, level: false, miss: None };
        let mut source = String::from(
            "@group(0) @binding(0) var<storage, read> filmValues: array<vec4f>;
@group(0) @binding(1) var filmMap1: texture_2d<f32>;
@group(0) @binding(2) var filmSampler1: sampler;
",
        );
        source.push_str(&super::source(&[Input::Picture { name: "photo".into(), read: "color".into(), edge: "repeat".into() }], &reach));
        source.push_str("@fragment fn main() -> @location(0) vec4f { return sample_photo(vec2f(0.5)); }\n");
        validate(&source);
    }

    #[test]
    fn refuses_shapes_it_cannot_read() {
        assert!(issue(&[Input::List { name: "a".into(), size: 5 }]).is_some());
        assert!(issue(&[Input::Grid { name: "b".into(), dimensions: 4, size: 1, edge: "clamp".into() }]).is_some());
        assert!(issue(&inputs()).is_none());
    }

    fn call(column: i32, cells: [u32; 3], parts: Vec<DataCall>) -> DataCall {
        DataCall { column, cells, low: [0.0; 3], high: [1.0; 3], edge: 0, parts }
    }

    #[test]
    fn packs_the_grids_of_a_grids_input_after_every_header() {
        let inputs = [Input::List { name: "path".into(), size: 2 }, Input::Grids { name: "boats".into(), dimensions: 1, size: 1, edge: "clamp".into() }];
        let given = [call(0, [3, 1, 1], vec![]), call(-1, [2, 1, 1], vec![call(1, [4, 1, 1], vec![]), call(2, [5, 1, 1], vec![])])];
        let floats = [6u64, 4, 5];
        let packed = pack("Boats", &inputs, &given, 8, 0, |column| Ok(floats[column as usize])).unwrap();
        let whole = |i: usize| packed.headers[i].to_bits();
        // The call's own 2 vec4s, then 2 inputs' headers and 2 grids' headers: the numbers start at float 56.
        assert_eq!((whole(0), whole(1)), (56, 3));
        // The grids input points at its grids' headers, after the inputs' own: vec4 2 + 2 × 3.
        assert_eq!((whole(12), whole(13)), (8, 2));
        // The path's 6 floats take two vec4s, then each grid's numbers start on a vec4 of their own.
        assert_eq!(whole(24), 64);
        assert_eq!(whole(36), 68);
        assert_eq!(packed.copies, vec![(0, 56, 6), (1, 64, 4), (2, 68, 5)]);
        assert_eq!(packed.floats, 76);
    }
}
