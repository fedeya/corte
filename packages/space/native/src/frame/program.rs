//! One set of pipelines per film program. Only parameter values and pictures vary per draw.
use super::{data, link, scene, shadow};
use crate::{
    failure,
    gpu::{Gpu, entry, gpu, storage_entry},
    store::{Material, Stage},
    world::World,
};
use napi::bindgen_prelude::Result;
use serde::Deserialize;
use std::fmt::Write;
use std::sync::Arc;
use wgpu::naga;

#[derive(Deserialize)]
struct Definition {
    name: String,
    /// Each parameter's name and the WGSL type it's read as.
    params: Vec<(String, String)>,
    /// What it reads by position, in order.
    #[serde(default)]
    inputs: Vec<data::Input>,
    /// What it reads of a camera, by name and role, in order: a mask's value, or a pass's picture.
    #[serde(default)]
    camera: Vec<(String, String)>,
    #[serde(default)]
    attributes: Vec<Attribute>,
    vertex: Option<String>,
    cutout: Option<String>,
    surface: Option<String>,
    composite: Option<Composite>,
    post: Option<String>,
    #[serde(default)]
    compute: Option<ComputeStage>,
    #[serde(default)]
    simulation: Option<SimulationStage>,
    #[serde(default)]
    declarations: Vec<link::Declaration>,
    #[serde(default)]
    uses: std::collections::BTreeMap<String, usize>,
}

/// A program that writes columns, run once an exposure over the elements its call counts.
#[derive(Deserialize)]
struct ComputeStage {
    // Optional helper functions for indexing the program's first input list.
    index: Option<String>,
    wgsl: String,
    outputs: Vec<Output>,
}

/// A simulation: the fields of each element's state, and its blocks.
#[derive(Deserialize)]
struct SimulationStage {
    state: Vec<Output>,
    init: String,
    update: String,
    #[serde(default)]
    graph: Option<super::simulate::source::Graph>,
    between: Option<String>,
}

#[derive(Deserialize)]
struct Output {
    name: String,
    size: usize,
}

#[derive(Deserialize)]
struct Attribute {
    name: String,
    step: Step,
    size: usize,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Step {
    Instance,
    Vertex,
}

// Bindings 0..14 hold the albedo, parameters and up to six sampled pictures.
const FIRST_COLUMN: u32 = 15;
/// Where a material's or an effect's fragments count their reads past a list's end: past every
/// picture an effect can sample.
const STATUS: u32 = 40;

/// Elements a workgroup of a compute program runs.
pub(super) const WORKGROUP: u32 = 64;

#[derive(Deserialize)]
struct Composite {
    alpha: Alpha,
    wgsl: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Alpha {
    Preserve,
    Blend,
}

pub(super) struct Surface {
    /// Whether it can cut pixels away.
    pub(super) cuts: bool,
    /// A vertex block invalidates the bounds of the uploaded mesh.
    pub(super) moves: bool,
    pub(super) solid: scene::Lit,
    pub(super) contacts: scene::Contacts,
    pub(super) layers: scene::Layers,
    pub(super) clear: scene::Lit,
    pub(super) transmission: Option<scene::Lit>,
    pub(super) volume: Option<scene::Volume>,
    pub(super) clear_depth: scene::Pane,
    pub(super) shadow: shadow::Shadow,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(super) enum Reads {
    #[default]
    Color,
    Normal,
    Depth,
}

pub(super) struct ComputePipelines {
    pub(super) index: Option<[wgpu::ComputePipeline; 2]>,
    pub(super) main: wgpu::ComputePipeline,
}

pub(super) enum Pipeline {
    Surface(Box<Surface>),
    Post(wgpu::RenderPipeline, Reads),
    Compute(ComputePipelines),
    Simulation(Arc<super::simulate::Pipelines>),
}

pub(crate) struct Program {
    pub(super) pipeline: Pipeline,
    pub(super) layout: wgpu::BindGroupLayout,
    pub(super) name: String,
    floats: usize,
    /// The pictures its camera reads sample, which every call gives.
    camera: usize,
    /// What it reads by position: the 2D grids of four floats bind a picture each, after the camera's.
    pub(super) data: Vec<data::Input>,
    pub(super) attributes: usize,
    /// The floats an element of each attribute and of each output takes, for a compute program.
    pub(super) sizes: Vec<usize>,
    pub(super) outputs: Vec<(String, usize)>,
}

pub(super) struct Bound {
    pub(super) program: Arc<Program>,
    pub(super) bindings: wgpu::BindGroup,
    /// Its values, and the numbers of its inputs copied into them from the exposure's columns:
    /// from a column, to where they start, in bytes, how many bytes.
    values: wgpu::Buffer,
    copies: Vec<(wgpu::Buffer, u64, u64)>,
    /// What its fragments counted of reads past each list's end, with the names of its inputs.
    pub(super) status: Option<(wgpu::Buffer, Vec<Option<String>>)>,
}

impl Bound {
    /// Copies its inputs' numbers into its values, after the computes that write them.
    pub(super) fn fill(&self, encoder: &mut wgpu::CommandEncoder) {
        for (column, at, bytes) in &self.copies {
            encoder.copy_buffer_to_buffer(column, 0, &self.values, *at, *bytes);
        }
    }
}

/// A call's values with its inputs packed after them: a buffer the call's numbers are copied into.
pub(super) fn values(gpu: &Gpu, label: &str, own: &[f32], packed: &data::Packed, columns: &crate::attributes::Columns) -> Result<(wgpu::Buffer, Vec<(wgpu::Buffer, u64, u64)>)> {
    use wgpu::util::DeviceExt;
    let mut contents: Vec<f32> = Vec::with_capacity(packed.floats as usize);
    contents.extend_from_slice(own);
    contents.extend_from_slice(&packed.headers);
    contents.resize((packed.floats as usize).max(4), 0.0);
    let buffer = gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some(label), contents: bytemuck::cast_slice(&contents), usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST });
    let copies = packed.copies.iter().map(|&(column, at, floats)| Ok((columns.buffer(column)?, at * 4, floats * 4))).collect::<Result<_>>()?;
    Ok((buffer, copies))
}

const VERTEX: &str = "let changed = filmVertex(FilmVertex(p.xyz, n, t, out.uv, instance.tint), filmParams()/*@vertex-attributes*/);
  p = vec4f(changed.position, 1.0);
  n = changed.normal;
  out.uv = changed.uv;
  out.tint = vec4f(changed.tint.rgb, instance.tint.a);
  t = changed.tangent;";
const CUTOUT: &str = "filmCutout(FilmPoint(in.local_position, in.world, normalize(in.normal), in.uv, in.tint), filmParams()/*@fragment-attributes*/);";
const SURFACE: &str = "let painted = filmSurface(FilmInput(in.local_position, in.world, normalize(in.normal), in.uv, in.tint, toward_eye, in.clip.xy / frame.size, frame.size, in.color_depth.w),
    FilmSurface(albedo, glow, normal, roughness, metalness), filmParams()/*@fragment-attributes*/);
  shiny = shiny || (paintable && (painted.metalness != metalness || painted.roughness != roughness));
  albedo = painted.color;
  glow = painted.emission;
  normal = normalize(painted.normal);
  roughness = clamp(painted.roughness, 0.02, 1.0);
  metalness = clamp(painted.metalness, 0.0, 1.0);";

const COMPOSITE: &str = "let sample = FilmCompositeInput(in.local_position, in.world, normalize(in.normal), in.uv, in.tint, toward_eye, in.clip.xy / frame.size, frame.size, in.color_depth.w, shaded.shadow);";

// A surface-only discard leaves an invisible caster behind. Inspect the parsed
// statements so comments and local names never trigger the diagnostic. Follow
// calls into the film's own functions, which WGSL forbids from recursing.
fn discard(module: &naga::Module, block: &naga::Block) -> Option<naga::Span> {
    use naga::Statement;
    block.span_iter().find_map(|(statement, span)| match statement {
        Statement::Kill => Some(*span),
        Statement::Block(nested) => discard(module, nested),
        Statement::If { accept, reject, .. } => discard(module, accept).or_else(|| discard(module, reject)),
        Statement::Switch { cases, .. } => cases.iter().find_map(|case| discard(module, &case.body)),
        Statement::Loop { body, continuing, .. } => discard(module, body).or_else(|| discard(module, continuing)),
        Statement::Call { function, .. } => discard(module, &module.functions[*function].body),
        _ => None,
    })
}

// A film's code is pasted into corte's module, beside functions of corte's own.
// It may call its own declarations and the readings blocks are given, never
// one of corte's by accident: the renderer has a `noise` of its own.
fn foreign_call(module: &naga::Module, block: &naga::Block) -> Option<(String, naga::Span)> {
    use naga::Statement;
    block.span_iter().find_map(|(statement, span)| match statement {
        Statement::Call { function, .. } => {
            let name = module.functions[*function].name.as_deref().unwrap_or_default();
            let given = name.starts_with(link::PREFIX) || data::PREFIXES.iter().any(|prefix| name.starts_with(prefix)) || matches!(name, "colorAt" | "depthAt" | "normalAt");
            (!given).then(|| (name.to_owned(), *span))
        }
        Statement::Block(nested) => foreign_call(module, nested),
        Statement::If { accept, reject, .. } => foreign_call(module, accept).or_else(|| foreign_call(module, reject)),
        Statement::Switch { cases, .. } => cases.iter().find_map(|case| foreign_call(module, &case.body)),
        Statement::Loop { body, continuing, .. } => foreign_call(module, body).or_else(|| foreign_call(module, continuing)),
        _ => None,
    })
}

pub(super) struct Sources {
    shared: String,
    vertex: Option<String>,
}

impl Sources {
    pub(super) fn shared(shared: String) -> Self {
        Self { shared, vertex: None }
    }

    pub(super) fn compile(self, device: &wgpu::Device, label: &str) -> (wgpu::ShaderModule, wgpu::ShaderModule) {
        let compile = |source: String| device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(super::visibility::shader(device, source).into()) });
        let shared = compile(self.shared);
        let vertex = self.vertex.map(compile).unwrap_or_else(|| shared.clone());
        (vertex, shared)
    }
}

impl Definition {
    // Carry one column per varying. Both shader modules and both cameras use
    // the same locations, even if only one stage reads an attribute.
    fn columns(&self, source: &mut String, shadow: bool) -> Result<()> {
        if self.attributes.is_empty() {
            return Ok(());
        }
        if self.attributes.len() > 4 || self.post.is_some() {
            return Err(failure("Declare up to four attributes on a material shader"));
        }
        let offset = super::params::slots(&self.params);
        let mut declarations = String::new();
        let mut fields = String::new();
        let mut members = String::new();
        let mut outputs = String::new();
        let mut record = String::new();
        let mut restore = String::new();
        let mut entry = String::new();
        let mut transfer = String::new();
        let mut load = String::new();
        let mut read = Vec::new();
        if !shadow {
            // With attributes n2.w holds the original placement row. The
            // common finish flags move into the call's parameter block.
            writeln!(outputs, "out.extra.x = filmValues[{offset}].y;").unwrap();
        }
        for (i, column) in self.attributes.iter().enumerate() {
            let Attribute { name, step, size } = column;
            let ty = match size {
                1 => "f32", 2 => "vec2f", 3 => "vec3f", 4 => "vec4f",
                _ => return Err(failure(format!("Invalid width of attribute {name}"))),
            };
            let (qualifier, row) = match step {
                Step::Instance => ("@interpolate(flat) ", "copy"),
                Step::Vertex => ("", "point"),
            };
            writeln!(declarations, "@group(1) @binding({}) var<storage, read> filmColumn{i}: array<f32>;", FIRST_COLUMN + i as u32).unwrap();
            writeln!(members, "  {name}: {ty},").unwrap();
            writeln!(fields, "  @location({}) {qualifier}filmAttr{i}: {ty},", 11 + i).unwrap();
            writeln!(transfer, "out.filmAttr{i} = in.filmAttr{i};").unwrap();
            if matches!(step, Step::Vertex) {
                writeln!(entry, "out.filmAttr{i} += offset.x * dpdx(input.filmAttr{i}) + offset.y * dpdy(input.filmAttr{i});").unwrap();
            }
            writeln!(outputs, "  out.filmAttr{i} = values.{name};").unwrap();
            let components: Vec<_> = (0..*size).map(|j| format!("filmColumn{i}[{row} * {size}u + {j}u]")).collect();
            writeln!(load, "  values.{name} = {ty}({});", components.join(", ")).unwrap();
            let swizzle = &"xyzw"[..*size];
            let slot = 8 + i;
            for (j, component) in swizzle.chars().enumerate() {
                let part = if *size == 1 { String::new() } else { format!("[{j}]") };
                writeln!(record, "records[at+{slot}u].{component} = in.filmAttr{i}{part};").unwrap();
            }
            writeln!(restore, "out.filmAttr{i} = field(ids, weights, {slot}u).{swizzle};").unwrap();
            read.push(format!("in.filmAttr{i}"));
        }
        writeln!(source, "{declarations}struct FilmAttributes {{\n{members}}}
fn filmAttributes(vertex: Vertex, instance: Instance) -> FilmAttributes {{
  let point = u32(vertex.position.w) + u32(filmValues[{offset}].x);
  let copy = u32(instance.n2.w);
  var values: FilmAttributes;
{load}  return values;
}}").unwrap();
        *source = source.replace("// @film-fields", &fields)
            .replace("// @film-transfer", &transfer)
            .replace("// @film-entry", &entry)
            .replace("// @record-fields", &record)
            .replace("// @read-fields", &restore)
            .replace("// @film-varyings", &format!("let values = filmAttributes(vertex, instance);\n  {outputs}"))
            .replace("/*@vertex-attributes*/", ", filmAttributes(vertex, instance)")
            .replace("/*@fragment-attributes*/", &format!(", FilmAttributes({})", read.join(", ")));
        Ok(())
    }

    /// The compute program's WGSL: the author's block in `filmCompute`, which reads `input.index`,
    /// `input.count`, `params` and `attributes` and writes `output`, and an entry point that loads
    /// an element's attributes, runs it and stores what it wrote, counting each element whose
    /// output isn't finite or falls outside its bounds.
    fn compute_source(&self) -> Result<String> {
        let stage = self.compute.as_ref().ok_or_else(|| failure("not a compute program"))?;
        let ty = |size: usize, name: &str| match size {
            1 => Ok("f32"), 2 => Ok("vec2f"), 3 => Ok("vec3f"), 4 => Ok("vec4f"),
            _ => Err(failure(format!("{}: invalid width for {name}", self.name))),
        };
        let params = super::params::block(&self.params, |k| format!("filmValues[{k}]")).map_err(|problem| failure(format!("{}: {problem}", self.name)))?;
        let header = params.slots;
        if let Some(problem) = link::check(&self.declarations, &self.uses) {
            return Err(failure(format!("{}: {problem}", self.name)));
        }
        let declarations = link::reached(&self.declarations, &self.uses, &[stage.wgsl.as_str()]);
        let scope = link::program_scope(&self.declarations, &self.uses);
        let own = |code: &str| if declarations.is_empty() { code.to_owned() } else { link::rename(code, &scope) };
        let mut source = String::from("@group(0) @binding(0) var<storage, read> filmValues: array<vec4f>;\n");
        for i in 0..self.attributes.len() {
            writeln!(source, "@group(0) @binding({}) var<storage, read> filmIn{i}: array<f32>;", 1 + i).unwrap();
        }
        for j in 0..stage.outputs.len() {
            writeln!(source, "@group(0) @binding({}) var<storage, read_write> filmOut{j}: array<f32>;", 1 + self.attributes.len() + j).unwrap();
        }
        let status = 1 + self.attributes.len() + stage.outputs.len();
        writeln!(source, "@group(0) @binding({status}) var<storage, read_write> filmStatus: array<atomic<u32>>;").unwrap();
        // Each picture a grid reads, a texture and its sampler after the counts.
        let pictures: Vec<(String, String)> = self.inputs.iter().filter(|input| input.pictured()).enumerate().map(|(i, _)| {
            writeln!(source, "@group(0) @binding({}) var filmMap{i}: texture_2d<f32>;\n@group(0) @binding({}) var filmSampler{i}: sampler;", status + 1 + 2 * i, status + 2 + 2 * i).unwrap();
            (format!("filmMap{i}"), format!("filmSampler{i}"))
        }).collect();
        let base = format!("{}u", header + 1 + 2 * stage.outputs.len());
        // A read past a list's end counts after the outputs' two counts each.
        let miss = |k: usize| format!("atomicAdd(&filmStatus[{}u], 1u);", 2 * stage.outputs.len() + k);
        source.push_str(&data::source(&self.inputs, &data::Reach { values: "filmValues", base: &base, pictures: &pictures, level: true, miss: Some(&miss) }));
        write!(source, "struct FilmParams {{\n{}", params.fields).unwrap();
        let init = format!("fn filmParams() -> FilmParams {{\n  var p: FilmParams;\n{}", params.load);
        write!(source, "}}\n{init}  return p;\n}}\nstruct FilmElement {{ index: u32, count: u32 }}\nstruct FilmAttributes {{\n").unwrap();
        if self.attributes.is_empty() {
            source.push_str("  unused: f32,\n");
        }
        let mut load = String::new();
        for (i, Attribute { name, size, .. }) in self.attributes.iter().enumerate() {
            writeln!(source, "  {name}: {},", ty(*size, name)?).unwrap();
            let parts: Vec<_> = (0..*size).map(|k| format!("filmIn{i}[index * {size}u + {k}u]")).collect();
            writeln!(load, "  attributes.{name} = {}({});", ty(*size, name)?, parts.join(", ")).unwrap();
        }
        source.push_str("}\nstruct FilmOutputs {\n");
        let mut store = String::new();
        for (j, Output { name, size }) in stage.outputs.iter().enumerate() {
            writeln!(source, "  {name}: {},", ty(*size, name)?).unwrap();
            let (low, high) = (header + 1 + 2 * j, header + 2 + 2 * j);
            writeln!(store, "  {{\n    let low = filmValues[{low}];\n    let high = filmValues[{high}];\n    var bad = false;\n    var outside = false;").unwrap();
            for k in 0..*size {
                let value = if *size == 1 { format!("output.{name}") } else { format!("output.{name}[{k}]") };
                let lane = ["x", "y", "z", "w"][k];
                writeln!(store, "    let v{k} = {value};\n    bad = bad || filmNotFinite(v{k});\n    outside = outside || v{k} < low.{lane} || v{k} > high.{lane};\n    filmOut{j}[index * {size}u + {k}u] = v{k};").unwrap();
            }
            writeln!(store, "    if (bad) {{ atomicAdd(&filmStatus[{}u], 1u); }} else if (outside && (u32(header.z) & {}u) != 0u) {{ atomicAdd(&filmStatus[{}u], 1u); }}\n  }}", 2 * j, 1u32 << j, 2 * j + 1).unwrap();
        }
        source.push_str("}\n");
        source.push_str(include_str!("compute/random.wgsl"));
        let mut spans: Vec<(String, usize, usize)> = Vec::new();
        for &i in &declarations {
            let declaration = &self.declarations[i];
            spans.push((declaration.name.clone(), source.lines().count() + 1, declaration.wgsl.lines().count().max(1)));
            writeln!(source, "{}", link::linked_source(&self.declarations, i)).unwrap();
        }
        if let Some(index) = &stage.index {
            if !matches!(self.inputs.as_slice(), [data::Input::List { .. }, ..]) {
                return Err(failure(format!(
                    "{}: an indexed compute requires a list as its first input",
                    self.name
                )));
            }
            // One head per output and one link per row of the first list. Clear and build are separate
            // dispatches so every reader sees the completed chains in stable order.
            writeln!(
                source,
                "@group(0) @binding({}) var<storage, read_write> filmB: array<atomic<u32>>;
{index}
@compute @workgroup_size({WORKGROUP})
fn filmClear(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {{
  let i = id.x + id.y * groups.x * {WORKGROUP}u;
  let heads = u32(filmValues[{header}].x);
  if (i < arrayLength(&filmB)) {{ atomicStore(&filmB[i], arrayLength(&filmB) - heads); }}
}}
@compute @workgroup_size({WORKGROUP})
fn filmBuild(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) groups: vec3u) {{
  let i = id.x + id.y * groups.x * {WORKGROUP}u;
  let heads = u32(filmValues[{header}].x);
  let rows = arrayLength(&filmB) - heads;
  if (i < rows) {{ filmInsert(i, rows, heads); }}
}}",
                status + 1
            )
            .unwrap();
        }
        let first = source.lines().count() + 3;
        write!(source, "fn filmCompute(input: FilmElement, params: FilmParams, attributes: FilmAttributes) -> FilmOutputs {{\n  var output: FilmOutputs;\n{}\n  return output;\n}}\n", own(&stage.wgsl)).unwrap();
        write!(source, "fn filmNotFinite(value: f32) -> bool {{ return (bitcast<u32>(value) & 0x7f800000u) == 0x7f800000u; }}
@compute @workgroup_size({WORKGROUP})
fn filmMain(@builtin(global_invocation_id) id: vec3u) {{
  let header = filmValues[{header}];
  let index = id.x + id.y * u32(header.y);
  let count = u32(header.x);
  if (index >= count) {{ return; }}
  var attributes: FilmAttributes;
{load}  let output = filmCompute(FilmElement(index, count), filmParams(), attributes);
{store}}}
").unwrap();
        let lines = stage.wgsl.lines().count();
        let diagnostic = |at: Option<naga::SourceLocation>, reason: String| {
            let line = at.map_or(0, |l| l.line_number as usize);
            let location = if (first..first + lines.max(1)).contains(&line) {
                format!("compute line {}", line + 1 - first)
            } else {
                spans.iter().find(|(_, at, n)| (*at..at + n).contains(&line)).map_or_else(|| "bindings".to_owned(), |(name, at, _)| format!("{name} line {}", line + 1 - at))
            };
            failure(format!("{} {location}: {}", self.name, link::unrenamed(&reason)))
        };
        let module = naga::front::wgsl::parse_str(&source).map_err(|e| diagnostic(e.location(&source), e.emit_to_string(&source)))?;
        naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .map_err(|e| diagnostic(e.location(&source), e.emit_to_string(&source)))?;
        Ok(source)
    }

    /// Whether a vertex block needs a module of its own: its blocks sample pictures, a grid's, which
    /// a vertex reads at its finest level, or a camera's, which no vertex reads, or read lists,
    /// whose reads past the end only fragments count.
    fn samples(&self) -> bool {
        self.inputs.iter().any(data::Input::pictured) || self.camera.iter().any(|(_, role)| role != "mask") || self.lists()
    }

    /// Whether it reads lists or grids by index, which count reads past their ends.
    fn lists(&self) -> bool {
        self.inputs.iter().any(data::Input::counted)
    }

    // The parameter builder reserves leading underscores for the renderer.
    fn planar(&self) -> bool {
        self.params.iter().any(|(name, ty)| name == "_reflectionPlane" && ty == "vec4f")
    }

    fn sources(&self, shadow_pass: bool) -> Result<Sources> {
        // A vertex has no screen-space derivatives. Only split the module when
        // sample_NAME needs different implementations in the two stages.
        let vertices = self.vertex.is_some() && self.samples();
        let fragments = self.cutout.is_some() || (!shadow_pass && (self.surface.is_some() || self.composite.is_some()));
        if vertices && fragments {
            Ok(Sources { vertex: Some(self.source(shadow_pass, true)?), shared: self.source(shadow_pass, false)? })
        } else {
            Ok(Sources::shared(self.source(shadow_pass, vertices)?))
        }
    }

    fn source(&self, shadow_pass: bool, vertex_sampling: bool) -> Result<String> {
        Ok(self.compile_source(shadow_pass, vertex_sampling)?.0)
    }

    fn compile_source(&self, shadow_pass: bool, vertex_sampling: bool) -> Result<(String, Reads)> {
        let vertex = self.vertex.as_ref().filter(|_| vertex_sampling || !self.samples());
        let cutout = self.cutout.as_ref().filter(|_| !vertex_sampling);
        let surface = self.surface.as_ref().filter(|_| !vertex_sampling && !shadow_pass);
        let composite = self.composite.as_ref().filter(|_| !vertex_sampling && !shadow_pass);
        if let Some(problem) = link::check(&self.declarations, &self.uses) {
            return Err(failure(format!("{}: {problem}", self.name)));
        }
        let blocks: Vec<&str> = [vertex, cutout, surface, composite.map(|c| &c.wgsl), self.post.as_ref()].into_iter().flatten().map(String::as_str).collect();
        let declarations = link::reached(&self.declarations, &self.uses, &blocks);
        let scope = link::program_scope(&self.declarations, &self.uses);
        let own = |code: &str| if declarations.is_empty() { code.to_owned() } else { link::rename(code, &scope) };
        let mut source = if self.post.is_some() {
            concat!(include_str!("post/post.wgsl"), "\n", include_str!("post/film.wgsl")).to_string()
        } else if shadow_pass { shadow::source() } else { scene::scene_source() };
        if vertex.is_some() {
            source = source.replace("// @film-vertex", VERTEX);
        }
        if cutout.is_some() {
            source = source.replace("// @film-cutout", CUTOUT);
        }
        if surface.is_some() {
            source = source.replace("// @film-surface", SURFACE);
        }
        if let Some(stage) = composite {
            let apply = match stage.alpha {
                Alpha::Preserve => "color = filmComposite(sample, color, filmParams()/*@fragment-attributes*/);",
                Alpha::Blend => "let layer = filmComposite(sample, vec4f(color, 1.0), filmParams()/*@fragment-attributes*/);
  opacity *= clamp(layer.a, 0.0, 1.0);
  color = layer.rgb;",
            };
            source = source.replace("// @film-composite", &format!("{COMPOSITE}\n  {apply}"));
            // Only a composite that writes alpha needs the light to say what a volume keeps.
            if matches!(stage.alpha, Alpha::Blend) {
                source = source.replace("// @film-coverage", "alpha = pane_at(in, front).layer.a;");
            }
        }
        let params = super::params::block(&self.params, |k| format!("filmValues[{k}]")).map_err(|problem| failure(format!("{}: {problem}", self.name)))?;
        write!(source, "\n@group(1) @binding(2) var<storage, read> filmValues: array<vec4f>;\nstruct FilmParams {{\n{}}}\nfn filmParams() -> FilmParams {{\n  var p: FilmParams;\n{}  return p;\n}}\n", params.fields, params.load).unwrap();
        let mut texture = 0;
        let mut mask = params.slots;
        for (key, role) in &self.camera {
            if role == "mask" {
                writeln!(source, "fn sample_{key}(uv: vec2f) -> f32 {{ return filmMask(uv, filmValues[{mask}].x); }}").unwrap();
                mask += 1;
                continue;
            }
            let i = texture;
            texture += 1;
            // The shadow pass must be independent of every view that uses its shadows.
            if shadow_pass || vertex_sampling {
                continue;
            }
            let sample = if role == "passDepth" {
                // Preserve the full f32 camera distance. The second channel records coverage.
                format!("vec4f(textureSampleLevel(filmMap{i}, filmSampler{i}, uv, 0.0).rg, 0.0, 0.0).xzwy")
            } else {
                format!("textureSample(filmMap{i}, filmSampler{i}, uv)")
            };
            writeln!(
                source,
                "@group(1) @binding({}) var filmMap{i}: texture_2d<f32>;
@group(1) @binding({}) var filmSampler{i}: sampler;
fn sample_{key}(uv: vec2f) -> vec4f {{ return {sample}; }}",
                3 + i * 2,
                4 + i * 2
            )
            .unwrap();
        }
        // Never infer the pair by role: an authored camera
        // may already have a color, depth or mask before these two slots.
        if surface.is_some() && self.planar() {
            let slot = |key: &str, role: &str| self.camera.iter().filter(|(_, r)| r != "mask")
                .position(|(name, kind)| name == key && kind == role)
                .ok_or_else(|| failure(format!("Missing {role} for planar reflections")));
            let color = slot("_reflectionColor", "passColor")?;
            let depth = slot("_reflectionDepth", "passDepth")?;
            source.push_str(include_str!("scene/planar.wgsl"));
            source = source.replace("// @film-reflection", &format!(
                "if (!tracing && frame.capture_read >= 0.0 && frame.capture_hidden.x < 0.0) {{
    let local = planar_light(at, direction, roughness, filmParams()._reflectionPlane, filmMap{color}, filmMap{depth});
    return local.rgb + (1.0 - local.a) * sky;
  }}"
            ));
        }
        let pictures: Vec<(String, String)> = self.inputs.iter().filter(|input| input.pictured()).enumerate().map(|(j, _)| {
            let i = texture + j;
            writeln!(source, "@group(1) @binding({}) var filmMap{i}: texture_2d<f32>;\n@group(1) @binding({}) var filmSampler{i}: sampler;", 3 + i * 2, 4 + i * 2).unwrap();
            (format!("filmMap{i}"), format!("filmSampler{i}"))
        }).collect();
        let base = format!("{}u", mask + usize::from(!self.attributes.is_empty()));
        // Fragments count a read past a list's end; a vertex, which can't write, reads zeros.
        let counts = self.lists() && !vertex_sampling;
        if counts {
            writeln!(source, "@group(1) @binding({STATUS}) var<storage, read_write> filmStatus: array<atomic<u32>>;").unwrap();
        }
        let miss = |k: usize| format!("atomicAdd(&filmStatus[{k}u], 1u);");
        source.push_str(&data::source(&self.inputs, &data::Reach { values: "filmValues", base: &base, pictures: &pictures, level: vertex_sampling, miss: counts.then_some(&miss as &dyn Fn(usize) -> String) }));
        if !shadow_pass && self.post.is_none() {
            source = source.replace("textureSample(filmMap", "surface_sample(filmMap");
        }
        self.columns(&mut source, shadow_pass)?;
        // Store original offsets separately. Compiler messages should name the author's lines.
        // Each entry spans from its first line to its last, the closing lines of a block included.
        let mut lines: Vec<(&str, usize, usize, usize)> = Vec::new();
        for &i in &declarations {
            let declaration = &self.declarations[i];
            let first = source.lines().count() + 1;
            let n = declaration.wgsl.lines().count().max(1);
            lines.push((&declaration.name, first, n, first + n - 1));
            writeln!(source, "{}", link::linked_source(&self.declarations, i)).unwrap();
        }
        let mut block = |name, header: &str, code: &str, tail: &str| {
            if self.attributes.is_empty() {
                writeln!(source, "{header}").unwrap();
            } else {
                writeln!(source, "{}", header.replace("params: FilmParams)", "params: FilmParams, attributes: FilmAttributes)")).unwrap();
            }
            let first = source.lines().count() + 1;
            let n = code.lines().count();
            lines.push((name, first, n, first + n + 1));
            writeln!(source, "{}\n{tail}\n}}", own(code)).unwrap();
        };
        if let Some(code) = vertex {
            block(
                "vertex",
                "struct FilmVertex { position: vec3f, normal: vec3f, tangent: vec3f, uv: vec2f, tint: vec4f }
fn filmVertex(original: FilmVertex, params: FilmParams) -> FilmVertex {
  var vertex = original;",
                code,
                "  return vertex;",
            );
        }
        if let Some(code) = cutout {
            block(
                "cutout",
                "struct FilmPoint { localPosition: vec3f, worldPosition: vec3f, worldNormal: vec3f, uv: vec2f, tint: vec4f }
fn filmCutout(input: FilmPoint, params: FilmParams) {",
                code,
                "",
            );
        }
        if let Some(code) = surface {
            block(
                "surface",
                "struct FilmSurface { color: vec3f, emission: vec3f, normal: vec3f, roughness: f32, metalness: f32 }
struct FilmInput { localPosition: vec3f, worldPosition: vec3f, worldNormal: vec3f, uv: vec2f, tint: vec4f, viewDirection: vec3f, screenUV: vec2f, screenSize: vec2f, depth: f32 }
fn filmSurface(input: FilmInput, original: FilmSurface, params: FilmParams) -> FilmSurface {
  var surface = original;",
                code,
                "  return surface;",
            );
        }
        if let Some(stage) = composite {
            let ty = match stage.alpha {
                Alpha::Preserve => "vec3f",
                Alpha::Blend => "vec4f",
            };
            block(
                "composite",
                &format!("struct FilmCompositeInput {{ localPosition: vec3f, worldPosition: vec3f, worldNormal: vec3f, uv: vec2f, tint: vec4f, viewDirection: vec3f, screenUV: vec2f, screenSize: vec2f, depth: f32, shadow: f32 }}
fn filmComposite(input: FilmCompositeInput, original: {ty}, params: FilmParams) -> {ty} {{
  var pixel = original;"),
                &stage.wgsl,
                "  return pixel;",
            );
        }
        if let Some(code) = &self.post {
            block(
                "post",
                "fn filmPost(input: FilmScreen, original: vec4f, params: FilmParams) -> vec4f {
  var pixel = original;",
                code,
                "  return pixel;",
            );
        }
        let diagnostic = |at: Option<naga::SourceLocation>, reason: String| {
            let line = at.map_or(0, |l| l.line_number as usize);
            let location = lines
                .iter()
                .find(|(_, first, _, last)| (*first..=*last).contains(&line))
                .map_or_else(|| "bindings".to_owned(), |(stage, first, n, _)| format!("{stage} line {}", (line + 1 - first).min(*n).max(1)));
            failure(format!("{} {location}: {}", self.name, link::unrenamed(&reason)))
        };
        let module = naga::front::wgsl::parse_str(&source).map_err(|e| diagnostic(e.location(&source), e.emit_to_string(&source)))?;
        for (_, function) in module.functions.iter() {
            let authored = matches!(function.name.as_deref(), Some("filmSurface" | "filmVertex" | "filmComposite" | "filmCutout" | "filmPost"))
                || function.name.as_deref().is_some_and(|name| name.starts_with(link::PREFIX));
            if authored && let Some((callee, span)) = foreign_call(&module, &function.body) {
                let reason = format!("{callee} isn't in uses. List the Space.wgsl declaration it calls");
                return Err(diagnostic(Some(span.location(&source)), reason));
            }
            if matches!(function.name.as_deref(), Some("filmSurface" | "filmVertex" | "filmComposite"))
                && let Some(span) = discard(&module, &function.body)
            {
                return Err(diagnostic(Some(span.location(&source)), "Move discard to cutout so the shadow has the same holes".into()));
            }
        }
        let info = naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::default())
            .validate(&module)
            .map_err(|e| diagnostic(e.location(&source), e.emit_to_string(&source)))?;
        // Track transitive reads in the validated entry point. Unused helper
        // functions and comments must not trigger an MSAA resolve.
        let mut reads = Reads::Color;
        if self.post.is_some() {
            let entry = module.entry_points.iter().position(|entry| entry.name == "fs_film").ok_or_else(|| failure("missing film post entry point"))?;
            let usage = info.get_entry_point(entry);
            for (handle, global) in module.global_variables.iter() {
                if usage[handle].is_empty() { continue; }
                match global.name.as_deref() {
                    Some("filmDepth") => { reads = Reads::Depth; break; }
                    Some("filmNormals") => reads = Reads::Normal,
                    _ => {}
                }
            }
        }
        // A discard in the cutout (including a linked helper) rejects one
        // triangle, not the entire ray. Only rewrite parsed kill statements.
        if !shadow_pass && cutout.is_some() {
            let mut kills = Vec::new();
            for (_, function) in module.functions.iter() {
                if function.name.as_deref().is_some_and(|name| name == "filmCutout" || name.starts_with(link::PREFIX)) {
                    let mut sites = Vec::new();
                    kill_sites(&function.body, &mut sites);
                    kills.extend(sites.into_iter().map(|at| (at, function.result.is_none())));
                }
            }
            kills.sort_unstable();
            for (at, void) in kills.into_iter().rev() {
                let reject = if void { "if (!tracing) { discard; } rejected = true; return" }
                    else { "if (!tracing) { discard; } rejected = true" };
                source.replace_range(at..at + "discard".len(), reject);
            }
        }
        Ok((source, reads))
    }
}

fn kill_sites(block: &naga::Block, sites: &mut Vec<usize>) {
    use naga::Statement;
    for (statement, span) in block.span_iter() {
        match statement {
            Statement::Kill => sites.push(span.to_range().unwrap().start),
            Statement::Block(block) => kill_sites(block, sites),
            Statement::If { accept, reject, .. } => {
                kill_sites(accept, sites);
                kill_sites(reject, sites);
            }
            Statement::Switch { cases, .. } => {
                for case in cases { kill_sites(&case.body, sites); }
            }
            Statement::Loop { body, continuing, .. } => {
                kill_sites(body, sites);
                kill_sites(continuing, sites);
            }
            _ => {}
        }
    }
}

enum ShaderSources {
    Surface(Sources, Sources),
    Post(String, Reads),
}

/// The surface and post programs sources have added, by the definition they were made from, while a
/// source still holds them. A film prepared again, or drawn by another thread, gets the program and
/// the pipelines its frames already made, rather than compiling the same shaders again.
static MADE: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, std::sync::Weak<Program>>>> = std::sync::LazyLock::new(Default::default);

impl Stage {
    pub(crate) fn add_shader(&self, json: &str) -> Result<u32> {
        let def: Definition = serde_json::from_str(json).map_err(failure)?;
        let gpu = gpu()?;
        let device = &gpu.device;
        if def.compute.is_some() {
            return self.add_compute(gpu, def);
        }
        if def.simulation.is_some() {
            return self.add_simulation(gpu, def);
        }
        if let Some(program) = MADE.lock().ok().and_then(|made| made.get(json)?.upgrade()) {
            return self.hold(program);
        }
        // The main image, normals, and depth use three slots.
        if let Some(problem) = data::issue(&def.inputs) {
            return Err(failure(format!("{}: {problem}", def.name)));
        }
        // A camera read's role, or none for a grid's picture, a texture slot each.
        let camera: Vec<&str> = def.camera.iter().map(|(_, role)| role.as_str()).filter(|role| *role != "mask").collect();
        let maps: Vec<Option<&str>> = camera.iter().map(|role| Some(*role)).chain(def.inputs.iter().filter(|input| input.pictured()).map(|_| None)).collect();
        let pictures = maps.len();
        let masks = def.camera.len() - camera.len();
        let available = if def.post.is_some() {
            device.limits().max_sampled_textures_per_shader_stage.saturating_sub(3).min(13) as usize
        } else {
            gpu.layouts.surface_inputs
        };
        if pictures > available {
            if def.planar() {
                return Err(failure(format!("{}: {pictures} textures requested, {available} available. Planar color and depth use 2. Remove {} other texture input(s).", def.name, pictures - available)));
            }
            return Err(failure(format!("{}: too many texture inputs ({available} available)", def.name)));
        }
        let sources = if def.post.is_some() {
            if def.surface.is_some() || def.vertex.is_some() || def.composite.is_some() || def.cutout.is_some() {
                return Err(failure("Use a post effect on the world and a surface shader on a mesh"));
            }
            let (source, reads) = def.compile_source(false, false)?;
            ShaderSources::Post(source, reads)
        } else {
            ShaderSources::Surface(def.sources(false)?, def.sources(true)?)
        };
        let both = wgpu::ShaderStages::VERTEX_FRAGMENT;
        let mut entries = vec![storage_entry(2, both)];
        if def.lists() {
            entries.push(entry(STATUS, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only: false }, has_dynamic_offset: false, min_binding_size: None }));
        }
        for i in 0..def.attributes.len() {
            entries.push(storage_entry(FIRST_COLUMN + i as u32, wgpu::ShaderStages::VERTEX));
        }
        for i in 0..=pictures as u32 {
            let binding = if i == 0 { 0 } else { i * 2 + 1 };
            if i == 0 && def.post.is_some() {
                entries.push(entry(1, wgpu::ShaderStages::FRAGMENT, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)));
                continue;
            }
            let role = i.checked_sub(1).and_then(|j| maps[j as usize]);
            let visibility = if i == 0 || role.is_some_and(|r| r.starts_with("pass")) { wgpu::ShaderStages::FRAGMENT } else { both };
            let depth = role.is_some_and(|r| r == "passDepth");
            entries.push(entry(
                binding,
                visibility,
                wgpu::BindingType::Texture {
                    sample_type: wgpu::TextureSampleType::Float { filterable: !depth },
                    view_dimension: wgpu::TextureViewDimension::D2,
                    multisampled: false,
                },
            ));
            entries.push(entry(
                binding + 1,
                visibility,
                wgpu::BindingType::Sampler(if depth { wgpu::SamplerBindingType::NonFiltering } else { wgpu::SamplerBindingType::Filtering }),
            ));
        }
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(&def.name), entries: &entries });
        let pipeline = match sources {
            ShaderSources::Surface(color, depth) => {
                let things = scene::Things::with_source(device, &gpu.layouts, color, &layout);
                // Frames make each pipeline the first time they draw with it. The one that draws
                // a solid, one-sided thing antialiased, the way most are drawn, is made now, inside
                // the error scope, so a film's mistake is told here, naming its shader.
                let solid = things.lit(scene::Mode::Solid);
                // A vertex block can write its alpha too.
                let cuts = def.cutout.is_some() || def.vertex.is_some();
                solid.get(scene::Way { many: true, double_sided: false, mirrored: false, traces: false, cuts });
                Pipeline::Surface(Box::new(Surface {
                    cuts,
                    moves: def.vertex.is_some(),
                    solid,
                    contacts: things.contacts(),
                    layers: things.layers(),
                    clear: things.lit(scene::Mode::Blend),
                    clear_depth: things.pane(scene::Mode::ClearDepth),
                    transmission: (pictures <= gpu.layouts.glass_inputs).then(|| things.lit(scene::Mode::Transmission)),
                    volume: (pictures <= gpu.layouts.glass_inputs).then(|| things.volume()),
                    shadow: shadow::Shadow::with_source(device, &gpu.layouts, depth, &layout),
                }))
            }
            ShaderSources::Post(source, reads) => Pipeline::Post(super::post::Kit::new(device, &gpu.layouts).film(&def.name, &source, &layout), reads),
        };
        let program = Program { pipeline, layout, name: def.name.clone(), floats: (super::params::slots(&def.params) + masks + usize::from(!def.attributes.is_empty())) * 4, camera: camera.len(), data: def.inputs.clone(), attributes: def.attributes.len(), sizes: Vec::new(), outputs: Vec::new() };
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(format!("{}: {error}", def.name)));
        }
        let program = Arc::new(program);
        if let Ok(mut made) = MADE.lock() {
            made.retain(|_, program| program.strong_count() > 0);
            made.insert(json.to_owned(), Arc::downgrade(&program));
        }
        self.hold(program)
    }

    fn keep(&self, program: Program) -> Result<u32> {
        self.hold(Arc::new(program))
    }

    fn hold(&self, program: Arc<Program>) -> Result<u32> {
        let mut programs = self.programs.write().map_err(|_| failure("shader store unavailable"))?;
        let index = programs.len() as u32;
        programs.push(program);
        Ok(index)
    }

    /// A compute program: its columns in, its columns out, and a count of what each output got wrong.
    fn add_compute(&self, gpu: &Gpu, def: Definition) -> Result<u32> {
        let device = &gpu.device;
        let stage = def.compute.as_ref().ok_or_else(|| failure("not a compute program"))?;
        if def.vertex.is_some() || def.surface.is_some() || def.composite.is_some() || def.cutout.is_some() || def.post.is_some() || !def.camera.is_empty() {
            return Err(failure(format!("{}: a compute program has one block and runs before any camera draws", def.name)));
        }
        if let Some(problem) = data::issue(&def.inputs) {
            return Err(failure(format!("{}: {problem}", def.name)));
        }
        let buffers =
            2 + def.attributes.len() + stage.outputs.len() + usize::from(stage.index.is_some());
        let most = device.limits().max_storage_buffers_per_shader_stage as usize;
        if stage.outputs.is_empty() || buffers > most {
            return Err(failure(format!("{}: give a compute program one or more outputs, and at most {} attributes and outputs together on this GPU", def.name, most.saturating_sub(2))));
        }
        let source = def.compute_source()?;
        let writes = |binding: usize, read_only: bool| entry(binding as u32, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Storage { read_only }, has_dynamic_offset: false, min_binding_size: None });
        let mut entries: Vec<_> = (0..buffers).map(|binding| writes(binding, binding <= def.attributes.len())).collect();
        for i in 0..def.inputs.iter().filter(|input| input.pictured()).count() {
            let at = (buffers + 2 * i) as u32;
            entries.push(entry(at, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: true }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false }));
            entries.push(entry(at + 1, wgpu::ShaderStages::COMPUTE, wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering)));
        }
        let scope = device.push_error_scope(wgpu::ErrorFilter::Validation);
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(&def.name), entries: &entries });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(&def.name), source: wgpu::ShaderSource::Wgsl(source.into()) });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(&def.name), bind_group_layouts: &[Some(&layout)], immediate_size: 0 });
        let compile = |entry| {
            device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some(&def.name),
                layout: Some(&pipeline_layout),
                module: &module,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let pipeline = ComputePipelines {
            index: stage
                .index
                .as_ref()
                .map(|_| [compile("filmClear"), compile("filmBuild")]),
            main: compile("filmMain"),
        };
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(format!("{}: {error}", def.name)));
        }
        self.keep(Program {
            pipeline: Pipeline::Compute(pipeline),
            layout,
            name: def.name.clone(),
            floats: super::params::slots(&def.params) * 4,
            camera: 0,
            data: def.inputs.clone(),
            attributes: def.attributes.len(),
            sizes: def.attributes.iter().map(|attribute| attribute.size).collect(),
            outputs: stage.outputs.iter().map(|output| (output.name.clone(), output.size)).collect(),
        })
    }

    /// A simulation: its pipelines, made once a process for its source, whichever stage adds it.
    fn add_simulation(&self, gpu: &Gpu, def: Definition) -> Result<u32> {
        let stage = def.simulation.as_ref().ok_or_else(|| failure("not a simulation"))?;
        if def.vertex.is_some() || def.surface.is_some() || def.composite.is_some() || def.cutout.is_some() || def.post.is_some() || def.compute.is_some() || !def.camera.is_empty() {
            return Err(failure(format!("{}: a simulation has its blocks and runs before any camera draws", def.name)));
        }
        if let Some(problem) = data::issue(&def.inputs) {
            return Err(failure(format!("{}: {problem}", def.name)));
        }
        if def.inputs.iter().any(data::Input::pictured) {
            return Err(failure(format!("{}: a simulation reads numbers, not pictures", def.name)));
        }
        let attributes: Vec<(String, usize)> = def.attributes.iter().map(|a| (a.name.clone(), a.size)).collect();
        let state: Vec<(String, usize)> = stage.state.iter().map(|o| (o.name.clone(), o.size)).collect();
        let pipelines = super::simulate::compile(gpu, &super::simulate::source::Shape {
            name: &def.name,
            params: &def.params,
            attributes: &attributes,
            state: &state,
            init: &stage.init,
            update: &stage.update,
            graph: stage.graph.as_ref(),
            between: stage.between.as_deref(),
            inputs: &def.inputs,
            declarations: &def.declarations,
            uses: &def.uses,
        })?;
        let layout = gpu.device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(&def.name), entries: &[] });
        self.keep(Program {
            pipeline: Pipeline::Simulation(pipelines),
            layout,
            name: def.name.clone(),
            floats: super::params::slots(&def.params) * 4,
            camera: 0,
            data: def.inputs.clone(),
            attributes: def.attributes.len(),
            sizes: Vec::new(),
            outputs: Vec::new(),
        })
    }

    /// The pipelines a simulation call runs.
    pub(super) fn simulation_program(&self, index: u32) -> Result<Arc<super::simulate::Pipelines>> {
        let programs = self.programs.read().map_err(|_| failure("shader store unavailable"))?;
        let program = programs.get(index as usize).ok_or_else(|| failure(format!("no simulation {index}")))?;
        match &program.pipeline {
            Pipeline::Simulation(pipelines) => Ok(Arc::clone(pipelines)),
            _ => Err(failure(format!("{} is not a simulation", program.name))),
        }
    }

    /// The program a compute call runs.
    pub(super) fn compute_program(&self, index: u32) -> Result<Arc<Program>> {
        let programs = self.programs.read().map_err(|_| failure("shader store unavailable"))?;
        let program = programs.get(index as usize).ok_or_else(|| failure(format!("no compute program {index}")))?;
        if !matches!(program.pipeline, Pipeline::Compute(_)) {
            return Err(failure(format!("{} is not a compute program", program.name)));
        }
        Ok(Arc::clone(program))
    }

    /// The floats of parameters a call of the program gives.
    pub(super) fn floats(program: &Program) -> usize {
        program.floats
    }

    pub(super) fn bind_shaders(&self, gpu: &Gpu, world: &World, materials: &[Material], frame: &[Material], outputs: &[super::camera::Image], columns: &crate::attributes::Columns) -> Result<Vec<Bound>> {
        if world.shaders.is_empty() {
            return Ok(Vec::new());
        }
        let programs = self.programs.read().map_err(|_| failure("shader store unavailable"))?;
        world
            .shaders
            .iter()
            .map(|call| {
                let program = programs.get(call.program as usize).ok_or_else(|| failure(format!("no shader {}", call.program)))?;
                if matches!(program.pipeline, Pipeline::Compute(_) | Pipeline::Simulation(_)) {
                    return Err(failure(format!("{} is a compute program: run it in the world's computes", program.name)));
                }
                let pictured = program.data.iter().filter(|input| input.pictured()).count();
                if call.params.len() != program.floats || call.inputs.len() != program.camera + pictured || call.attributes.len() != program.attributes {
                    return Err(failure(format!("{}: the call's values disagree with its program", program.name)));
                }
                let packed = data::pack(&program.name, &program.data, &call.data, call.params.len() as u64, pictured, |column| columns.floats(column))?;
                let (values, copies) = values(gpu, "shader values", &call.params, &packed, columns)?;
                let mut entries = vec![wgpu::BindGroupEntry { binding: 2, resource: values.as_entire_binding() }];
                for (i, &index) in call.attributes.iter().enumerate() {
                    entries.push(wgpu::BindGroupEntry { binding: FIRST_COLUMN + i as u32, resource: columns.get(index)? });
                }
                // The main picture, then the camera's, then a picture for each 2D grid of four
                // floats: the call's next, or white where numbers fill it.
                let (camera, pictures) = call.inputs.split_at(program.camera);
                let mut pictures = pictures.iter().copied();
                let grids: Vec<Option<i32>> = program.data.iter().filter(|input| input.pictured()).map(|_| pictures.next()).collect();
                let slots = std::iter::once(Some(call.texture)).chain(camera.iter().copied().map(Some)).chain(grids);
                for (i, index) in slots.enumerate() {
                    if i == 0 && matches!(program.pipeline, Pipeline::Post(..)) {
                        entries.push(wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&gpu.passes.cameras.linear) });
                        continue;
                    }
                    let (view, sampler) = match index {
                        Some(index) if i > 0 && i <= program.camera && index < 0 => {
                            let output = outputs.get((-index - 1) as usize).ok_or_else(|| failure("missing camera pass output"))?;
                            (output.view, output.sampler)
                        }
                        _ => {
                            let picture = match index.map(usize::try_from) {
                                None | Some(Err(_)) => &gpu.white,
                                Some(Ok(j)) if j < materials.len() => &materials[j],
                                Some(Ok(j)) => frame.get(j - materials.len()).ok_or_else(|| failure(format!("no shader texture {j}")))?,
                            };
                            (&picture.view, &picture.sampler)
                        }
                    };
                    let binding = if i == 0 { 0 } else { i as u32 * 2 + 1 };
                    entries.push(wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(view) });
                    entries.push(wgpu::BindGroupEntry { binding: binding + 1, resource: wgpu::BindingResource::Sampler(sampler) });
                }
                let lists: Vec<Option<String>> = program.data.iter().map(|input| input.counted().then(|| input.name().to_owned())).collect();
                let status = lists.iter().any(Option::is_some).then(|| {
                    use wgpu::util::DeviceExt;
                    gpu.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("shader check"), contents: &vec![0u8; lists.len().max(4) * 4], usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC })
                });
                if let Some(buffer) = &status {
                    entries.push(wgpu::BindGroupEntry { binding: STATUS, resource: buffer.as_entire_binding() });
                }
                let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("film material"), layout: &program.layout, entries: &entries });
                Ok(Bound { program: Arc::clone(program), bindings, values, copies, status: status.map(|buffer| (buffer, lists)) })
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shader() -> Definition {
        Definition {
            name: "Flag".into(),
            attributes: vec![],
            post: None,
            params: vec![("wind".into(), "vec2f".into()), ("ink".into(), "vec3f".into())],
            inputs: vec![data::Input::Picture { name: "mask".into(), read: "color".into(), edge: "clamp".into() }],
            camera: vec![],
            vertex: Some("vertex.position.x += params.wind.x * sample_mask(vertex.uv).x;".into()),
            cutout: Some("if (sample_mask(input.uv).x < 0.5) { discard; }".into()),
            composite: Some(Composite { alpha: Alpha::Blend, wgsl: "pixel.a = input.shadow;".into() }),
            surface: Some("// discard is OK in a comment\nsurface.color = params.ink;".into()),
            compute: None,
            simulation: None,
            declarations: vec![],
            uses: Default::default(),
        }
    }

    fn swirl(wgsl: &str) -> Definition {
        Definition {
            name: "Swirl".into(),
            params: vec![("time".into(), "f32".into()), ("seed".into(), "f32".into())],
            inputs: vec![],
            camera: vec![],
            attributes: vec![Attribute { name: "home".into(), step: Step::Instance, size: 3 }],
            vertex: None,
            cutout: None,
            surface: None,
            composite: None,
            post: None,
            compute: Some(ComputeStage {
                index: None,
                wgsl: wgsl.into(),
                outputs: vec![
                    Output {
                        name: "position".into(),
                        size: 3,
                    },
                    Output {
                        name: "fade".into(),
                        size: 1,
                    },
                ],
            }),
            simulation: None,
            declarations: vec![],
            uses: Default::default(),
        }
    }

    #[test]
    fn a_compute_block_reads_its_element_and_writes_each_output() {
        let source = swirl("output.position = attributes.home + vec3f(random(input.index, u32(params.seed)) * params.time);\noutput.fade = f32(input.index) / f32(input.count);").compute_source().unwrap();
        // Each output is checked and stored a component at a time, and bounded only where its bit is set.
        assert!(source.contains("filmOut0[index * 3u + 2u] = v2;"));
        assert!(source.contains("filmOut1[index * 1u + 0u] = v0;"));
        assert!(source.contains("(u32(header.z) & 2u) != 0u"));
        assert!(source.contains("attributes.home = vec3f(filmIn0[index * 3u + 0u]"));
    }

    #[test]
    fn an_ordered_list_index_is_built_before_the_compute() {
        let mut def = swirl("output.fade = f32(atomicLoad(&filmB[input.index]));");
        def.compute.as_mut().unwrap().index = Some("fn filmInsert(index: u32, rows: u32, heads: u32) { atomicMin(&filmB[index % heads], index); }".into());
        assert!(def.compute_source().is_err());
        def.inputs.push(data::Input::List {
            name: "positions".into(),
            size: 3,
        });
        def.inputs.push(data::Input::List {
            name: "coordinates".into(),
            size: 1,
        });
        let source = def.compute_source().unwrap();
        assert!(source.contains("fn filmClear("));
        assert!(source.contains("fn filmBuild("));
    }

    #[test]
    fn a_compute_mistake_names_the_line_of_the_block() {
        for (code, line) in [("output.position = vec3f(0.0);\noutput.fade = missing;", 2), ("let a = 1.0;\nlet b = 2.0;\noutput.colour = vec3f(a, b, 0.0);", 3)] {
            let error = swirl(code).compute_source().err().unwrap();
            assert!(error.reason.contains(&format!("Swirl compute line {line}")), "{}", error.reason);
        }
    }

    #[test]
    fn attributes_cross_split_modules_and_shadow_cutouts() {
        let mut def = shader();
        def.attributes = vec![
            Attribute { name: "fade".into(), step: Step::Instance, size: 1 },
            Attribute { name: "bend".into(), step: Step::Vertex, size: 3 },
        ];
        def.vertex = Some("vertex.position += attributes.bend * sample_mask(vertex.uv).x;".into());
        def.cutout = Some("if (attributes.fade < 0.1) { discard; }".into());
        def.surface = Some("surface.emission += attributes.bend;".into());
        def.composite.as_mut().unwrap().wgsl = "pixel.a *= attributes.fade;".into();
        for shadow in [true, false] {
            def.sources(shadow).unwrap();
        }
    }

    #[test]
    fn post_reads_only_the_buffers_used_by_the_film() {
        for (code, expected) in [
            ("pixel = colorAt(input.screenUV); // depthAt", Reads::Color),
            ("pixel.a = sample_mask(input.screenUV);", Reads::Normal),
            ("pixel = vec4f(normalAt(input.screenUV), 1);", Reads::Normal),
            ("pixel.r = depthAt(input.screenUV).distance;", Reads::Depth),
        ] {
            let mut def = shader();
            def.surface = None;
            def.vertex = None;
            def.cutout = None;
            def.composite = None;
            def.inputs.clear();
            def.camera = vec![("mask".into(), "mask".into())];
            def.post = Some(code.into());
            assert_eq!(def.compile_source(false, false).unwrap().1, expected);
        }
    }

    #[test]
    fn shares_movement_and_holes_but_only_the_camera_sees_the_finish() {
        let def = shader();
        for shadows in [false, true] {
            let sources = def.sources(shadows).unwrap();
            let vertex = sources.vertex.unwrap();
            assert!(vertex.contains("let changed = filmVertex("));
            assert!(vertex.contains("textureSampleLevel(filmMap0"));
            assert!(sources.shared.contains(if shadows { "textureSample(filmMap0" } else { "surface_sample(filmMap0" }));
            assert!(sources.shared.contains("filmCutout(FilmPoint("));
            assert_eq!(sources.shared.contains("filmSurface("), !shadows);
            assert_eq!(sources.shared.contains("filmComposite("), !shadows);
        }
    }

    #[test]
    fn only_surface_and_composite_blocks_can_read_a_camera() {
        let mut def = shader();
        def.inputs.clear();
        def.camera = vec![("mask".into(), "passMask".into())];
        let vertex = def.sources(false).err().unwrap();
        assert!(vertex.reason.contains("Flag vertex line 1"), "{}", vertex.reason);
        def.vertex = None;
        let cutout = def.sources(true).err().unwrap();
        assert!(cutout.reason.contains("Flag cutout line 1"));
        def.cutout = None;
        def.surface = Some("surface.color = sample_mask(input.screenUV).rgb;".into());
        def.composite = Some(Composite { alpha: Alpha::Preserve, wgsl: "pixel = sample_mask(input.screenUV).rgb;".into() });
        def.sources(false).unwrap();
        def.sources(true).unwrap();
    }

    #[test]
    fn preserved_coverage_cannot_write_alpha_and_composites_cannot_discard() {
        for (alpha, wgsl) in [(Alpha::Preserve, "pixel.a = 0.0;"), (Alpha::Blend, "discard;")] {
            let mut def = shader();
            def.composite = Some(Composite { alpha, wgsl: wgsl.into() });
            let error = def.sources(false).err().unwrap();
            assert!(error.reason.contains("Flag composite line 1"), "{}", error.reason);
        }
    }

    fn noise() -> Vec<link::Declaration> {
        let declare = |name: &str, wgsl: &str| link::Declaration { name: name.into(), wgsl: wgsl.into(), uses: Default::default() };
        vec![
            declare("hash", "fn hash(cell: vec3i, seed: u32) -> f32 {\n  var h = bitcast<vec3u>(cell) * vec3u(1597334673u, 3812015801u, 2798796415u);\n  let n = (h.x ^ h.y ^ h.z ^ seed) * 747796405u;\n  return f32(n >> 8u) / 16777216.0;\n}"),
            // The renderer has a function of its own named noise.
            link::Declaration { uses: [("hash".to_owned(), 0)].into(), ..declare("noise", "fn noise(p: vec3f, seed: u32) -> f32 {\n  let c = vec3i(floor(p));\n  return hash(c, seed);\n}") },
        ]
    }

    fn linked(def: &mut Definition) {
        def.declarations = noise();
        def.uses = [("noise".to_owned(), 1)].into();
    }

    #[test]
    fn links_the_films_functions_beside_the_renderers_own_names() {
        let mut def = shader();
        linked(&mut def);
        def.surface = Some("surface.roughness = noise(input.worldPosition * 4.0, 7u) + 0.5 * noise(vec3f(input.uv * 40.0, 0.0), 8u);".into());
        let sources = def.sources(false).unwrap();
        assert!(sources.shared.contains("fn film_own_1_noise(p: vec3f, seed: u32)"));
        assert!(sources.shared.contains("return film_own_0_hash(c, seed);"));
        // The shadow pass draws no finish, so it links neither function.
        let shadow = def.sources(true).unwrap();
        assert!(!shadow.shared.contains("film_own_"));
        def.post = Some("pixel.r = noise(vec3f(input.screenUV * 9.0, 0.0), 3u);".into());
        (def.surface, def.vertex, def.cutout, def.composite) = (None, None, None, None);
        assert!(def.compile_source(false, false).unwrap().0.contains("fn film_own_0_hash("));
    }

    #[test]
    fn an_unused_function_leaves_the_program_unchanged() {
        let plain = shader();
        let mut def = shader();
        linked(&mut def);
        for shadow in [false, true] {
            let (a, b) = (plain.sources(shadow).unwrap(), def.sources(shadow).unwrap());
            assert_eq!(a.shared, b.shared);
            assert_eq!(a.vertex, b.vertex);
        }
    }

    #[test]
    fn locates_mistakes_in_the_films_functions() {
        let mut def = shader();
        linked(&mut def);
        def.declarations[0].wgsl = def.declarations[0].wgsl.replace("seed) * 747796405u", "params.seed) * 747796405u");
        def.surface = Some("surface.roughness = noise(input.worldPosition, 1u);".into());
        let error = def.sources(false).err().unwrap();
        assert!(error.reason.contains("Flag hash line 3"), "{}", error.reason);
        assert!(!error.reason.contains(link::PREFIX), "{}", error.reason);
    }

    #[test]
    fn a_function_inherits_the_limits_of_the_block_that_calls_it() {
        let declare = |wgsl: &str| vec![link::Declaration { name: "edge".into(), wgsl: wgsl.into(), uses: Default::default() }];
        let mut def = shader();
        def.uses = [("edge".to_owned(), 0)].into();
        def.declarations = declare("fn edge(p: vec2f) {\n  if (p.x > 0.5) { discard; }\n}");
        def.surface = Some("edge(input.uv);".into());
        let error = def.sources(false).err().unwrap();
        assert!(error.reason.contains("Move discard to cutout"), "{}", error.reason);
        def.surface = None;
        def.cutout = Some("edge(input.uv);".into());
        def.sources(false).unwrap();
        def.sources(true).unwrap();
        // A camera input exists only in the camera's module. Shadows still link.
        def.inputs.clear();
        def.camera = vec![("mask".into(), "passMask".into())];
        def.vertex = None;
        def.cutout = None;
        def.declarations = declare("fn edge(uv: vec2f) -> f32 {\n  return sample_mask(uv).r;\n}");
        def.surface = Some("surface.roughness = edge(input.screenUV);".into());
        def.sources(false).unwrap();
        def.sources(true).unwrap();
        // A local edge in the cutout must not pull the camera helper into shadows.
        def.cutout = Some("let edge = input.uv.x; if (edge > 0.5) { discard; }".into());
        def.sources(false).unwrap();
        assert!(!def.sources(true).unwrap().shared.contains("film_own_0_edge"));
        def.cutout = Some("if (edge(input.uv) > 0.5) { discard; }".into());
        let error = def.sources(true).err().unwrap();
        assert!(error.reason.contains("Flag edge line 2"), "{}", error.reason);
    }

    #[test]
    fn calls_none_of_the_renderers_own_functions() {
        let mut def = shader();
        // common.wgsl has a noise of its own, with a signature a film could match.
        def.surface = Some("// first\nsurface.roughness = noise(input.uv);".into());
        let error = def.sources(false).err().unwrap();
        assert!(error.reason.contains("Flag surface line 2: noise isn't in uses"), "{}", error.reason);
        linked(&mut def);
        def.surface = Some("surface.roughness = noise(input.worldPosition, 1u);".into());
        def.sources(false).unwrap();
        // hash lists nothing, so the noise it calls is corte's.
        def.declarations[0].wgsl = def.declarations[0].wgsl.replace("/ 16777216.0;", "/ 16777216.0 + noise(vec2f(0.0));");
        let error = def.sources(false).err().unwrap();
        assert!(error.reason.contains("Flag hash line 4: noise isn't in uses"), "{}", error.reason);
    }

    #[test]
    fn locates_mistakes_in_each_authored_block() {
        for (stage, code) in [("vertex", "vertex.normal = missing;"), ("surface", "if (input.uv.x > 0.5) { discard; }"), ("cutout", "let direction = input.viewDirection;")] {
            let mut def = shader();
            let slot = match stage {
                "vertex" => &mut def.vertex,
                "surface" => &mut def.surface,
                _ => &mut def.cutout,
            };
            *slot = Some(format!("// first\n{code}"));
            let error = def.sources(false).err().unwrap();
            assert!(error.reason.contains(&format!("Flag {stage} line 2")), "{}", error.reason);
        }
    }
}
