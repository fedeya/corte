//! One set of pipelines per film program. Only parameter values and pictures vary per draw.
use super::{link, scene, shadow, storage};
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
    params: Vec<(String, usize)>,
    inputs: Vec<String>,
    #[serde(default)]
    attributes: Vec<Attribute>,
    roles: std::collections::HashMap<String, String>,
    vertex: Option<String>,
    cutout: Option<String>,
    surface: Option<String>,
    composite: Option<Composite>,
    post: Option<String>,
    #[serde(default)]
    declarations: Vec<link::Declaration>,
    #[serde(default)]
    uses: std::collections::BTreeMap<String, usize>,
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
    pub(super) solid: scene::Lit,
    pub(super) layers: scene::Layers,
    pub(super) clear: scene::Lit,
    pub(super) transmission: Option<scene::Lit>,
    pub(super) pane: scene::Pane,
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

pub(super) enum Pipeline {
    Surface(Box<Surface>),
    Post(wgpu::RenderPipeline, Reads),
}

pub(crate) struct Program {
    pub(super) pipeline: Pipeline,
    layout: wgpu::BindGroupLayout,
    floats: usize,
    pictures: usize,
    attributes: usize,
}

pub(super) struct Bound {
    pub(super) program: Arc<Program>,
    pub(super) bindings: wgpu::BindGroup,
}

const VERTEX: &str = "let changed = filmVertex(FilmVertex(p.xyz, n, t, out.uv, instance.tint), filmParams()/*@vertex-attributes*/);
  p = vec4f(changed.position, 1.0);
  n = changed.normal;
  out.uv = changed.uv;
  out.tint = vec4f(changed.tint.rgb, instance.tint.a);
  t = changed.tangent;";
const CUTOUT: &str = "filmCutout(FilmPoint(in.local_position, in.world, normalize(in.normal), in.uv, in.tint), filmParams()/*@fragment-attributes*/);";
const SURFACE: &str = "let painted = filmSurface(FilmInput(in.local_position, in.world, normalize(in.normal), in.uv, in.tint, toward_eye, in.clip.xy / frame.size, frame.size, in.depth),
    FilmSurface(albedo, glow, normal, roughness, metalness), filmParams()/*@fragment-attributes*/);
  shiny = shiny || (in.extra.z >= 0.0 && (painted.metalness != metalness || painted.roughness != roughness));
  albedo = painted.color;
  glow = painted.emission;
  normal = normalize(painted.normal);
  roughness = clamp(painted.roughness, 0.02, 1.0);
  metalness = clamp(painted.metalness, 0.0, 1.0);";

const COMPOSITE: &str = "let toward_eye = select(-frame.forward, normalize(frame.eye - in.world), frame.projection.z > 0.5);
  let sample = FilmCompositeInput(in.local_position, in.world, normalize(in.normal), in.uv, in.tint, toward_eye, in.clip.xy / frame.size, frame.size, in.depth, shaded.shadow);";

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
            let given = name.starts_with(link::PREFIX) || name.starts_with("sample_") || matches!(name, "colorAt" | "depthAt" | "normalAt");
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
        let compile = |source: String| device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(source.into()) });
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
        let offset = self.params.len();
        let mut declarations = String::new();
        let mut fields = String::new();
        let mut members = String::new();
        let mut outputs = String::new();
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
            writeln!(outputs, "  out.filmAttr{i} = values.{name};").unwrap();
            let components: Vec<_> = (0..*size).map(|j| format!("filmColumn{i}[{row} * {size}u + {j}u]")).collect();
            writeln!(load, "  values.{name} = {ty}({});", components.join(", ")).unwrap();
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
            .replace("// @film-varyings", &format!("let values = filmAttributes(vertex, instance);\n  {outputs}"))
            .replace("/*@vertex-attributes*/", ", filmAttributes(vertex, instance)")
            .replace("/*@fragment-attributes*/", &format!(", FilmAttributes({})", read.join(", ")));
        Ok(())
    }

    fn sources(&self, shadow_pass: bool) -> Result<Sources> {
        // A vertex has no screen-space derivatives. Only split the module when
        // sample_NAME needs different implementations in the two stages.
        let vertices = self.vertex.is_some() && !self.inputs.is_empty();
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
        let vertex = self.vertex.as_ref().filter(|_| vertex_sampling || self.inputs.is_empty());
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
        }
        source.push_str("\n@group(1) @binding(2) var<storage, read> filmValues: array<vec4f>;\nstruct FilmParams {\n");
        let mut init = String::from("fn filmParams() -> FilmParams {\n  var p: FilmParams;\n");
        if self.params.is_empty() {
            source.push_str("  unused: f32,\n");
        }
        for (i, (key, size)) in self.params.iter().enumerate() {
            let (ty, swizzle) = match size {
                1 => ("f32", "x"),
                2 => ("vec2f", "xy"),
                3 => ("vec3f", "xyz"),
                4 => ("vec4f", "xyzw"),
                _ => return Err(failure(format!("{}: invalid width for {key}", self.name))),
            };
            writeln!(source, "  {key}: {ty},").unwrap();
            writeln!(init, "  p.{key} = filmValues[{i}].{swizzle};").unwrap();
        }
        write!(source, "}}\n{init}  return p;\n}}\n").unwrap();
        let mut texture = 0;
        let mut mask = self.params.len();
        for key in &self.inputs {
            if self.roles.get(key).is_some_and(|r| r == "mask") {
                writeln!(source, "fn sample_{key}(uv: vec2f) -> f32 {{ return filmMask(uv, filmValues[{mask}].x); }}").unwrap();
                mask += 1;
                continue;
            }
            let i = texture;
            texture += 1;
            // The shadow pass must be independent of every view that uses its shadows.
            if (shadow_pass || vertex_sampling) && self.roles.get(key).is_some_and(|role| role.starts_with("pass")) {
                continue;
            }
            let sample = if self.roles.get(key).is_some_and(|role| role == "passDepth") {
                // Preserve the full f32 camera distance. The second channel records coverage.
                format!("vec4f(textureSampleLevel(filmMap{i}, filmSampler{i}, uv, 0.0).rg, 0.0, 0.0).xzwy")
            } else if vertex_sampling {
                format!("textureSampleLevel(filmMap{i}, filmSampler{i}, uv, 0.0)")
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
        Ok((source, reads))
    }
}

enum ShaderSources {
    Surface(Sources, Sources),
    Post(String, Reads),
}

impl Stage {
    pub(crate) fn add_shader(&self, json: &str) -> Result<u32> {
        let def: Definition = serde_json::from_str(json).map_err(failure)?;
        let gpu = gpu()?;
        let device = &gpu.device;
        // The main image, normals, and depth use three slots.
        let maps: Vec<_> = def.inputs.iter().map(|key| def.roles.get(key).map(String::as_str)).filter(|role| *role != Some("mask")).collect();
        let pictures = maps.len();
        let masks = def.inputs.len() - pictures;
        let available = if def.post.is_some() {
            device.limits().max_sampled_textures_per_shader_stage.saturating_sub(3).min(13) as usize
        } else {
            gpu.layouts.surface_inputs
        };
        if pictures > available {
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
                Pipeline::Surface(Box::new(Surface {
                    solid: things.lit(scene::Mode::Solid),
                    layers: things.layers(),
                    clear: things.lit(scene::Mode::Blend),
                    pane: things.pane(scene::Mode::Pane),
                    clear_depth: things.pane(scene::Mode::ClearDepth),
                    transmission: (pictures <= gpu.layouts.glass_inputs).then(|| things.lit(scene::Mode::Transmission)),
                    shadow: shadow::Shadow::with_source(device, &gpu.layouts, depth, &layout),
                }))
            }
            ShaderSources::Post(source, reads) => Pipeline::Post(super::post::Kit::new(device, &gpu.layouts).film(&def.name, &source, &layout), reads),
        };
        let program = Program { pipeline, layout, floats: (def.params.len() + masks + usize::from(!def.attributes.is_empty())) * 4, pictures, attributes: def.attributes.len() };
        if let Some(error) = pollster::block_on(scope.pop()) {
            return Err(failure(format!("{}: {error}", def.name)));
        }
        let mut programs = self.programs.write().map_err(|_| failure("shader store unavailable"))?;
        let index = programs.len() as u32;
        programs.push(Arc::new(program));
        Ok(index)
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
                if call.params.len() != program.floats || call.inputs.len() != program.pictures || call.attributes.len() != program.attributes {
                    return Err(failure("shader arguments disagree with its declaration"));
                }
                let values = storage(&gpu.device, "shader values", bytemuck::cast_slice(&call.params), 16);
                let mut entries = vec![wgpu::BindGroupEntry { binding: 2, resource: values.as_entire_binding() }];
                for (i, &index) in call.attributes.iter().enumerate() {
                    entries.push(wgpu::BindGroupEntry { binding: FIRST_COLUMN + i as u32, resource: columns.get(index)? });
                }
                for (i, index) in std::iter::once(i64::from(call.texture)).chain(call.inputs.iter().copied().map(i64::from)).enumerate() {
                    if i == 0 && matches!(program.pipeline, Pipeline::Post(..)) {
                        entries.push(wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(&gpu.passes.cameras.linear) });
                        continue;
                    }
                    let (view, sampler) = if i > 0 && index < 0 {
                        let output = outputs.get((-index - 1) as usize).ok_or_else(|| failure("missing camera pass output"))?;
                        (output.view, output.sampler)
                    } else {
                        let picture = match usize::try_from(index) {
                            Err(_) => &gpu.white,
                            Ok(j) if j < materials.len() => &materials[j],
                            Ok(j) => frame.get(j - materials.len()).ok_or_else(|| failure(format!("no shader texture {j}")))?,
                        };
                        (&picture.view, &picture.sampler)
                    };
                    let binding = if i == 0 { 0 } else { i as u32 * 2 + 1 };
                    entries.push(wgpu::BindGroupEntry { binding, resource: wgpu::BindingResource::TextureView(view) });
                    entries.push(wgpu::BindGroupEntry { binding: binding + 1, resource: wgpu::BindingResource::Sampler(sampler) });
                }
                let bindings = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor { label: Some("film material"), layout: &program.layout, entries: &entries });
                Ok(Bound { program: Arc::clone(program), bindings })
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
            params: vec![("wind".into(), 2), ("ink".into(), 3)],
            inputs: vec!["mask".into()],
            roles: Default::default(),
            vertex: Some("vertex.position.x += params.wind.x * sample_mask(vertex.uv).x;".into()),
            cutout: Some("if (sample_mask(input.uv).x < 0.5) { discard; }".into()),
            composite: Some(Composite { alpha: Alpha::Blend, wgsl: "pixel.a = input.shadow;".into() }),
            surface: Some("// discard is OK in a comment\nsurface.color = params.ink;".into()),
            declarations: vec![],
            uses: Default::default(),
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
            def.roles.insert("mask".into(), "mask".into());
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
            assert!(sources.shared.contains("textureSample(filmMap0"));
            assert!(sources.shared.contains("filmCutout(FilmPoint("));
            assert_eq!(sources.shared.contains("filmSurface("), !shadows);
            assert_eq!(sources.shared.contains("filmComposite("), !shadows);
        }
    }

    #[test]
    fn only_surface_and_composite_blocks_can_read_a_camera() {
        let mut def = shader();
        def.roles.insert("mask".into(), "passMask".into());
        let vertex = def.sources(false).err().unwrap();
        assert!(vertex.reason.contains("Flag vertex line 1"));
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
        def.roles.insert("mask".into(), "passMask".into());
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
