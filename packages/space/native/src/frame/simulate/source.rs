//! A simulation's WGSL: the film's three blocks, each in a function of its own, and three entry
//! points that share one layout. `filmInit` writes state 0, `filmUpdate` writes the next state of
//! an element from the last state of all of them, and `filmRead` writes the state at a moment,
//! between two steps or at one, and counts what's wrong with it.
//!
//! Every entry point writes `filmOut` at its own element only and reads `filmA` and `filmB`, which
//! nothing writes while it runs: an element can read any other's last state and no two elements
//! race, whatever the film's code does.

use crate::failure;
use napi::bindgen_prelude::Result;
use std::fmt::Write;
use wgpu::naga;

use super::super::program::WORKGROUP;

/// Bindings before the attributes: the header, the step's tick and the table of parameters.
pub(crate) const FIRST_ATTRIBUTE: u32 = 3;
/// At most this many state fields: the read's checks and its bounds hold a slot for each.
pub(crate) const FIELDS: usize = 8;
/// Where the checks keep the first step that read past the end: of the state, at this slot, and
/// of each input, at the slots after it. Each starts at `u32::MAX`.
pub(crate) const MISSES: usize = 2 * FIELDS;

/// A linked compute call writes slots of a shared working buffer. Fixed-size
/// columns precede columns sized by the number of simulation elements.
#[derive(serde::Deserialize)]
pub(crate) struct Graph {
    #[serde(default)]
    pub(crate) indexed: bool,
    pub(crate) fixed: u32,
    pub(crate) stride: u32,
    pub(crate) passes: Vec<Pass>,
    pub(crate) checks: Vec<String>,
}

#[derive(serde::Deserialize)]
pub(crate) struct Pass {
    pub(crate) name: String,
    pub(crate) count: Option<u32>,
    pub(crate) wgsl: String,
}

/// What a film declared of a simulation, as the source is made from it.
pub(crate) struct Shape<'a> {
    pub(crate) name: &'a str,
    pub(crate) params: &'a [(String, String)],
    pub(crate) attributes: &'a [(String, usize)],
    pub(crate) state: &'a [(String, usize)],
    pub(crate) init: &'a str,
    pub(crate) graph: Option<&'a Graph>,
    pub(crate) update: &'a str,
    pub(crate) between: Option<&'a str>,
    pub(crate) inputs: &'a [super::super::data::Input],
    pub(crate) declarations: &'a [super::super::link::Declaration],
    pub(crate) uses: &'a std::collections::BTreeMap<String, usize>,
}

fn ty(name: &str, size: usize) -> Result<&'static str> {
    match size {
        1 => Ok("f32"),
        2 => Ok("vec2f"),
        3 => Ok("vec3f"),
        4 => Ok("vec4f"),
        _ => Err(failure(format!("invalid width for {name}"))),
    }
}

fn component(value: &str, size: usize, k: usize) -> String {
    if size == 1 { value.to_owned() } else { format!("{value}[{k}]") }
}

/// The state's floats an element: its fields one after another.
pub(crate) fn stride(state: &[(String, usize)]) -> usize {
    state.iter().map(|(_, size)| size).sum()
}

/// The module, checked by naga: a mistake in a block names the block and its line.
pub(crate) fn source(shape: &Shape<'_>) -> Result<String> {
    let Shape { name, params, attributes, state, init, update, graph, between, inputs, declarations, uses } = shape;
    use super::super::{data, link};
    if let Some(problem) = link::check(declarations, uses) {
        return Err(failure(format!("{name}: {problem}")));
    }
    let passes = graph.map_or(&[][..], |g| &g.passes[..]);
    let blocks: Vec<&str> = [Some(*init), Some(*update), *between].into_iter().flatten().chain(passes.iter().map(|pass| pass.wgsl.as_str())).collect();
    let reached = link::reached(declarations, uses, &blocks);
    let scope = link::program_scope(declarations, uses);
    let own = |code: &str| if reached.is_empty() { code.to_owned() } else { link::rename(code, &scope) };
    let stride = stride(state);
    let mut source = String::from(
        "struct FilmHeader {
  count: u32,
  grid: u32,
  rows: u32,
  base: u32,
  rate: f32,
  toward: f32,
  bounded: u32,
  low: array<vec4f, 8>,
  high: array<vec4f, 8>,
}
@group(0) @binding(0) var<uniform> filmHeader: FilmHeader;
@group(0) @binding(1) var<uniform> filmTick: vec4u;
@group(0) @binding(2) var<storage, read> filmTable: array<vec4f>;
",
    );
    for i in 0..attributes.len() {
        writeln!(source, "@group(0) @binding({}) var<storage, read> filmIn{i}: array<f32>;", FIRST_ATTRIBUTE as usize + i).unwrap();
    }
    let after = FIRST_ATTRIBUTE as usize + attributes.len();
    // A step borrows the readback scratch buffer at B. Only interpolation
    // needs B for another state, and it runs after all the step dispatches.
    // Indexed steps use integer atomics for bucket heads and links. Keep the
    // same binding for the temporary columns and the later interpolation read.
    let indexed = graph.is_some_and(|g| g.indexed);
    let word = if indexed { "atomic<u32>" } else { "f32" };
    let access = if graph.is_some() { "read_write" } else { "read" };
    writeln!(
        source,
        "@group(0) @binding({}) var<storage, read> filmA: array<f32>;
@group(0) @binding({}) var<storage, {access}> filmB: array<{word}>;
@group(0) @binding({}) var<storage, read_write> filmOut: array<f32>;
@group(0) @binding({}) var<storage, read_write> filmStatus: array<atomic<u32>>;",
        after,
        after + 1,
        after + 2,
        after + 3
    )
    .unwrap();

    if indexed {
        source.push_str("fn filmScratchLoad(i: u32) -> f32 { return bitcast<f32>(atomicLoad(&filmB[i])); }
fn filmScratchStore(i: u32, value: f32) { atomicStore(&filmB[i], bitcast<u32>(value)); }
");
    }

    // Parameters: a row of vec4s for each step, the last row held past the table's end.
    let block = crate::frame::params::block(params, |k| format!("filmTable[row + {k}u]")).map_err(|problem| failure(format!("{name}: {problem}")))?;
    let row = block.slots.max(1);
    write!(
        source,
        "struct FilmParams {{\n{}}}\nfn filmParamsAt(step: u32) -> FilmParams {{\n  let row = min(step, filmHeader.rows - 1u) * {row}u;\n  var p: FilmParams;\n{}  return p;\n}}\n",
        block.fields, block.load
    )
    .unwrap();
    // The step an entry point runs, which a read past an end records.
    source.push_str("var<private> filmStepNow: u32;\n");
    // What it reads by position follows the table, read once for the whole run.
    let base = format!("filmHeader.rows * {row}u");
    let miss = |k: usize| format!("atomicMin(&filmStatus[{}u], filmStepNow);", MISSES + 1 + k);
    source.push_str(&data::source(inputs, &data::Reach { values: "filmTable", base: &base, pictures: &[], level: true, miss: Some(&miss) }));

    source.push_str("struct FilmStep { index: u32, count: u32, step: u32, time: f32, deltaTime: f32, toward: f32 }\nstruct FilmAttributes {\n");
    if attributes.is_empty() {
        source.push_str("  unused: f32,\n");
    }
    let mut load = String::from("fn filmAttributesAt(index: u32) -> FilmAttributes {\n  var attributes: FilmAttributes;\n");
    for (i, (key, size)) in attributes.iter().enumerate() {
        writeln!(source, "  {key}: {},", ty(key, *size)?).unwrap();
        let parts: Vec<_> = (0..*size).map(|k| format!("filmIn{i}[index * {size}u + {k}u]")).collect();
        writeln!(load, "  attributes.{key} = {}({});", ty(key, *size)?, parts.join(", ")).unwrap();
    }
    write!(source, "}}\n{load}  return attributes;\n}}\nstruct FilmState {{\n").unwrap();

    // The state, interleaved: an element's fields one after another, `stride` floats in all.
    let mut fields = String::new();
    let mut loads = [String::new(), String::new()];
    let mut store = String::new();
    let mut offset = 0;
    for (key, size) in state.iter() {
        writeln!(fields, "  {key}: {},", ty(key, *size)?).unwrap();
        for (load, buffer) in loads.iter_mut().zip(["filmA", "filmB"]) {
            let parts: Vec<_> = (0..*size).map(|k| {
                if indexed && buffer == "filmB" {
                    format!("filmScratchLoad(at + {}u)", offset + k)
                } else {
                    format!("{buffer}[at + {}u]", offset + k)
                }
            }).collect();
            writeln!(load, "  s.{key} = {}({});", ty(key, *size)?, parts.join(", ")).unwrap();
        }
        for k in 0..*size {
            writeln!(store, "  filmOut[at + {}u] = {};", offset + k, component(&format!("s.{key}"), *size, k)).unwrap();
        }
        offset += size;
    }
    source.push_str(&fields);
    source.push_str("}\n");
    for (load, which) in loads.iter().zip(["A", "B"]) {
        write!(source, "fn filmLoad{which}(index: u32) -> FilmState {{\n  var s: FilmState;\n  let at = index * {stride}u;\n{load}  return s;\n}}\n").unwrap();
    }
    write!(source, "fn filmStore(index: u32, s: FilmState) {{\n  let at = index * {stride}u;\n{store}}}\n").unwrap();
    writeln!(
        source,
        "// Another element's last state. An index past the last fails the frame, at the step it was read.
fn stateAt(index: u32) -> FilmState {{
  if (index >= filmHeader.count) {{ atomicMin(&filmStatus[{MISSES}u], filmStepNow); }}
  return filmLoadA(min(index, filmHeader.count - 1u));
}}"
    )
    .unwrap();
    source.push_str(include_str!("../compute/random.wgsl"));
    let mut spans: Vec<(String, usize, usize)> = Vec::new();
    for &i in &reached {
        spans.push((declarations[i].name.clone(), source.lines().count() + 1, declarations[i].wgsl.lines().count().max(1)));
        writeln!(source, "{}", link::linked_source(declarations, i)).unwrap();
    }

    if let Some(graph) = graph {
        // Include the layout and diagnostics in the source cache key.
        writeln!(source, "// graph {} {} {:?}", graph.fixed, graph.stride, graph.checks).unwrap();
        writeln!(source, "fn filmStepIssue(i: u32) {{ atomicMin(&filmStatus[{}u + i], filmStepNow); }}", MISSES + 1 + inputs.len()).unwrap();
        // Dispatches are ordered by step. Only threads in the earliest failing
        // dispatch compete for the smallest offending row of this check.
        writeln!(source, "fn filmRowIssue(i: u32, row: u32) {{
  if (atomicMin(&filmStatus[{}u + i], filmStepNow) >= filmStepNow) {{
    atomicMin(&filmStatus[{}u + i], row);
  }}
}}", MISSES + 1 + inputs.len(), MISSES + 1 + inputs.len() + graph.checks.len()).unwrap();
        for (i, pass) in passes.iter().enumerate() {
            let count = match pass.count {
                Some(n) if (1..=4_194_304).contains(&n) => format!("{n}u"),
                Some(_) => return Err(failure(format!("{name}: invalid population for {}", pass.name))),
                None => "filmHeader.count".to_owned(),
            };
            let code = own(&pass.wgsl);
            spans.push((format!("{} #{}", pass.name, i + 1), source.lines().count() + 1, code.lines().count()));
            writeln!(source, "{code}
@compute @workgroup_size({WORKGROUP})
fn filmPass{i}(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {{
  let index = id.x + id.y * groups.x * {WORKGROUP}u;
  if (index >= {count}) {{ return; }}
  filmStepNow = filmHeader.base + filmTick.x;
  filmCall{i}(index, {count});
}}").unwrap();
        }
    }
    // The film's blocks, each the body of a function: where each starts, to name a mistake's line.
    let mut blocks = Vec::new();
    let mut block = |source: &mut String, label: &'static str, head: &str, start: &str, code: &str| {
        writeln!(source, "{head} {{\n  {start}").unwrap();
        blocks.push((label, source.lines().count() + 1, code.lines().count().max(1)));
        writeln!(source, "{}\n  return output;\n}}", own(code)).unwrap();
    };
    block(&mut source, "init", "fn filmInitBlock(input: FilmStep, params: FilmParams, attributes: FilmAttributes) -> FilmState", "var output: FilmState;", init);
    block(&mut source, "update", "fn filmUpdateBlock(input: FilmStep, params: FilmParams, attributes: FilmAttributes, state: FilmState) -> FilmState", "var output = state;", update);
    let blend: String = state.iter().map(|(key, _)| format!("output.{key} = mix(before.{key}, after.{key}, input.toward);\n")).collect();
    block(
        &mut source,
        "between",
        "fn filmBetweenBlock(input: FilmStep, params: FilmParams, attributes: FilmAttributes, before: FilmState, after: FilmState) -> FilmState",
        "var output: FilmState;",
        between.unwrap_or(&blend),
    );

    // The read's checks: a count of values that aren't finite and one of values outside the
    // field's bounds, for each field.
    let mut checks = String::new();
    for (j, (key, size)) in state.iter().enumerate() {
        let lane = ["x", "y", "z", "w"];
        write!(checks, "  {{\n    var bad = false;\n    var outside = false;\n").unwrap();
        for k in 0..*size {
            let value = component(&format!("output.{key}"), *size, k);
            writeln!(checks, "    bad = bad || filmNotFinite({value});\n    outside = outside || {value} < filmHeader.low[{j}].{} || {value} > filmHeader.high[{j}].{};", lane[k], lane[k]).unwrap();
        }
        writeln!(checks, "    if (bad) {{ atomicAdd(&filmStatus[{}u], 1u); }} else if (outside && (filmHeader.bounded & {}u) != 0u) {{ atomicAdd(&filmStatus[{}u], 1u); }}\n  }}", 2 * j, 1u32 << j, 2 * j + 1).unwrap();
    }
    write!(
        source,
        "fn filmNotFinite(value: f32) -> bool {{ return (bitcast<u32>(value) & 0x7f800000u) == 0x7f800000u; }}
fn filmElement(id: vec3u) -> u32 {{ return id.x + id.y * filmHeader.grid; }}
fn filmInput(index: u32, step: u32, toward: f32) -> FilmStep {{
  return FilmStep(index, filmHeader.count, step, (f32(step) + toward) / filmHeader.rate, 1.0 / filmHeader.rate, toward);
}}
@compute @workgroup_size({WORKGROUP})
fn filmInit(@builtin(global_invocation_id) id: vec3u) {{
  let index = filmElement(id);
  if (index >= filmHeader.count) {{ return; }}
  filmStepNow = 0u;
  filmStore(index, filmInitBlock(filmInput(index, 0u, 0.0), filmParamsAt(0u), filmAttributesAt(index)));
}}
@compute @workgroup_size({WORKGROUP})
fn filmUpdate(@builtin(global_invocation_id) id: vec3u) {{
  let index = filmElement(id);
  if (index >= filmHeader.count) {{ return; }}
  let step = filmHeader.base + filmTick.x;
  filmStepNow = step;
  filmStore(index, filmUpdateBlock(filmInput(index, step, 0.0), filmParamsAt(step), filmAttributesAt(index), filmLoadA(index)));
}}
@compute @workgroup_size({WORKGROUP})
fn filmRead(@builtin(global_invocation_id) id: vec3u) {{
  let index = filmElement(id);
  if (index >= filmHeader.count) {{ return; }}
  let step = filmHeader.base;
  filmStepNow = step;
  var output = filmLoadA(index);
  if (filmHeader.toward > 0.0) {{
    output = filmBetweenBlock(filmInput(index, step, filmHeader.toward), filmParamsAt(step), filmAttributesAt(index), output, filmLoadB(index));
  }}
  filmStore(index, output);
{checks}}}
"
    )
    .unwrap();

    let diagnostic = |at: Option<naga::SourceLocation>, reason: String| {
        let line = at.map_or(0, |l| l.line_number as usize);
        let location = blocks
            .iter()
            .find(|(_, first, lines)| (*first..*first + *lines).contains(&line))
            .map(|(label, first, _)| format!("{label} line {}", line + 1 - first))
            .or_else(|| spans.iter().find(|(_, at, n)| (*at..at + n).contains(&line)).map(|(label, at, _)| format!("{label} line {}", line + 1 - at)))
            .unwrap_or_else(|| "bindings".to_owned());
        failure(format!("{name} {location}: {}", link::unrenamed(&reason)))
    };
    let module = naga::front::wgsl::parse_str(&source).map_err(|e| diagnostic(e.location(&source), e.emit_to_string(&source)))?;
    naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
        .validate(&module)
        .map_err(|e| diagnostic(e.location(&source), e.emit_to_string(&source)))?;
    Ok(source)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rain<'a>(update: &'a str, between: Option<&'a str>) -> (Vec<(String, String)>, Vec<(String, usize)>, &'a str, Option<&'a str>) {
        (vec![("seed".into(), "f32".into()), ("wind".into(), "vec3f".into())], vec![("position".into(), 3), ("speed".into(), 1)], update, between)
    }

    fn made(update: &str, between: Option<&str>) -> Result<String> {
        let (params, state, update, between) = rain(update, between);
        source(&Shape { name: "Rain", graph: None, params: &params, attributes: &[("home".into(), 2)], state: &state, init: "output.position = vec3f(attributes.home, 1.0);", update, between, inputs: &[], declarations: &[], uses: &Default::default() })
    }

    #[test]
    fn an_update_reads_the_last_state_and_writes_its_own_element() {
        let source = made("output.position = state.position + params.wind * input.deltaTime;\noutput.speed = stateAt(input.index + 1u).speed;", None).unwrap();
        assert!(source.contains("filmStore(index, filmUpdateBlock(filmInput(index, step, 0.0), filmParamsAt(step), filmAttributesAt(index), filmLoadA(index)));"));
        // The state is interleaved, four floats an element, and only filmOut is written.
        assert!(source.contains("filmOut[at + 3u] = s.speed;"));
        assert!(source.contains("s.position = vec3f(filmA[at + 0u], filmA[at + 1u], filmA[at + 2u]);"));
        assert!(!source.contains("filmA[at + 0u] ="));
        // Without a between block, each field blends in a straight line.
        assert!(source.contains("output.speed = mix(before.speed, after.speed, input.toward);"));
        assert!(source.contains("p.wind = filmTable[row + 1u].xyz;"));
    }

    #[test]
    fn a_mistake_names_its_block_and_line() {
        for (update, between, at) in [
            ("output.position = state.position;\noutput.speed = missing;", None, "update line 2"),
            ("output.position = state.position;", Some("output = before;\noutput.colour = 1.0;"), "between line 2"),
        ] {
            let error = made(update, between).err().unwrap();
            assert!(error.reason.contains(&format!("Rain {at}")), "{}", error.reason);
        }
    }
}
