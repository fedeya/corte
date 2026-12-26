//! TypeScript's side of what this crate reads, written from its own types by `cargo test`: the
//! settings a frame's JSON holds (`world.rs`, through ts-rs), and where each part of a vertex and
//! an instance goes in their rows of floats (`layout.rs`). TypeScript writes frames to these, so a
//! field renamed here fails its type check. The test fails, and writes the file again, when the
//! file is out of date: commit what it wrote.

use std::fmt::Write;
use std::path::Path;

use ts_rs::{Config, TS};

use crate::layout::{CASTS_SHADOW, CLEAR, DOUBLE_SIDED, FINISH_COAT, FINISH_COAT_ROUGHNESS, FINISH_METALNESS, FINISH_ROUGHNESS, Field, INSTANCE_FLOATS, INSTANCE_HEADER, Instance, LAYER_ANISOTROPY, LAYER_ANISOTROPY_STRENGTH, LAYER_IRIDESCENCE, LAYER_IRIDESCENCE_THICKNESS, LAYER_MAPS, LAYER_SHEEN_COLOR, LAYER_SHEEN_ROUGHNESS, LAYER_THICKNESS, LAYER_TRANSMISSION, MIRRORED, OPTICS_LAYERS, OPTICS_MATTE, OPTICS_SHINY, OPTICS_VOLUME, TRANSMITS, VOLUME, VERTEX_FLOATS, Vertex};
use crate::world::{AreaLamp, CameraPass, Capture, PassOutput, Bloom, Focus, Fog, Lamp, LampShadow, Light, Occlusion, Outline, PictureSky, Rays, ShaderCall, DataCall, ComputeCall, SimulationCall, Isosurface, PointPack, CopyPack, CopyLevels, Shadow, Sky, World};

const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/internal/generated/space-native.ts");

fn camel(name: &str) -> String {
    let mut out = String::new();
    let mut upper = false;
    for character in name.chars() {
        if character == '_' {
            upper = true;
        } else if upper {
            out.extend(character.to_uppercase());
            upper = false;
        } else {
            out.push(character);
        }
    }
    out
}

/// A comment as TSDoc, indented by `indent`.
fn tsdoc(doc: &str, indent: &str) -> String {
    let lines: Vec<&str> = doc.lines().map(str::trim).filter(|line| !line.is_empty()).collect();
    match lines.as_slice() {
        [] => String::new(),
        [line] => format!("{indent}/** {line} */\n"),
        lines => format!("{indent}/**\n{}{indent} */\n", lines.iter().map(|line| format!("{indent} * {line}\n")).collect::<String>()),
    }
}

/// A struct ts-rs declares, `type Name = { field: Type, … };` on one line with its fields' comments
/// inside, as an interface laid out as the repository's formatter lays one out.
fn interface(decl: &str) -> String {
    let name = decl.trim_start_matches("type ").split(" =").next().expect("a declaration");
    let body = &decl[decl.find('{').expect("an object") + 1..decl.rfind('}').expect("an object")];
    // Its fields, split at commas outside brackets and comments.
    let mut fields = vec![String::new()];
    let (mut depth, mut comment) = (0, false);
    let characters: Vec<char> = body.chars().collect();
    for (index, &character) in characters.iter().enumerate() {
        let next = characters.get(index + 1).copied();
        match character {
            '/' if next == Some('*') => comment = true,
            '/' if comment && index > 0 && characters[index - 1] == '*' => comment = false,
            '[' | '<' | '{' | '(' if !comment => depth += 1,
            ']' | '>' | '}' | ')' if !comment => depth -= 1,
            ',' if !comment && depth == 0 => {
                fields.push(String::new());
                continue;
            }
            _ => {}
        }
        fields.last_mut().expect("a field").push(character);
    }
    let mut out = format!("interface {name} {{\n");
    for field in fields.iter().map(|field| field.trim()).filter(|field| !field.is_empty()) {
        let (doc, field) = match field.find("*/") {
            Some(end) => (field[..end].trim_start_matches("/**").lines().map(|line| line.trim().trim_start_matches('*')).collect::<Vec<_>>().join("\n"), field[end + 2..].trim()),
            None => (String::new(), field),
        };
        out.push_str(&tsdoc(&doc, "  "));
        writeln!(out, "  {field}").unwrap();
    }
    out.push_str("}\n");
    out
}

/// Where each field that isn't a pad starts, in floats, a line each.
fn offsets(fields: &[Field]) -> String {
    fields.iter().filter(|field| !field.name.starts_with('_')).map(|field| format!("  {}: {},\n", camel(field.name), field.offset / 4)).collect()
}

fn typescript() -> String {
    let cfg = Config::new().with_array_tuple_limit(4);
    let mut out = String::new();
    out.push_str(
        "// Made by `cargo test` in packages/space/native from its world.rs and layout.rs: change those, not this.\n\
         // What corte-space reads of a frame: its settings, as JSON, and its rows of floats.\n\n",
    );
    for decl in [
        World::decl(&cfg),
        Light::decl(&cfg),
        Shadow::decl(&cfg),
        LampShadow::decl(&cfg),
        Lamp::decl(&cfg),
        AreaLamp::decl(&cfg),
        ShaderCall::decl(&cfg),
        DataCall::decl(&cfg),
        ComputeCall::decl(&cfg),
        SimulationCall::decl(&cfg),
        Isosurface::decl(&cfg),
        PointPack::decl(&cfg),
        CopyPack::decl(&cfg),
        CopyLevels::decl(&cfg),
        CameraPass::decl(&cfg),
        PassOutput::decl(&cfg),
        Sky::decl(&cfg),
        PictureSky::decl(&cfg),
        Fog::decl(&cfg),
        Occlusion::decl(&cfg),
        Focus::decl(&cfg),
        Bloom::decl(&cfg),
        Outline::decl(&cfg),
        Rays::decl(&cfg),
        Capture::decl(&cfg),
    ] {
        writeln!(out, "{}", interface(&decl)).unwrap();
    }
    out.push_str(
        "/** Readonly all the way down, so readonly values fit. */\n\
         type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T\n\n\
         /** A frame's settings, as corte-space reads them from its JSON. */\n\
         export type WorldSettings = Frozen<World>\n\n",
    );

    writeln!(out, "/** Floats a vertex, and where each part of it starts. */").unwrap();
    writeln!(out, "export const Vertex = {{\n  floats: {VERTEX_FLOATS},\n{}}} as const\n", offsets(Vertex::FIELDS)).unwrap();

    writeln!(out, "/** What an instance's flags say. */").unwrap();
    writeln!(out, "export const LAMP_BYTES = {} as const\n", std::mem::size_of::<crate::layout::LampUniform>()).unwrap();
    writeln!(out, "export const InstanceFlags = {{").unwrap();
    for (name, flag) in [("castsShadow", CASTS_SHADOW), ("mirrored", MIRRORED), ("clear", CLEAR), ("doubleSided", DOUBLE_SIDED), ("transmits", TRANSMITS), ("volume", VOLUME)] {
        writeln!(out, "  {name}: {flag},").unwrap();
    }
    writeln!(out, "}} as const\n").unwrap();
    writeln!(out, "/** What a thing's optics block says of it, in the w of its last row. */").unwrap();
    writeln!(out, "export const Optics = {{ shiny: {OPTICS_SHINY}, matte: {OPTICS_MATTE}, layers: {OPTICS_LAYERS}, volume: {OPTICS_VOLUME} }} as const\n").unwrap();
    writeln!(out, "/** Which of its mesh's layer maps a thing reads, in its layers' flags; and how many layers the maps have. */").unwrap();
    writeln!(out, "export const LayerMaps = {{").unwrap();
    writeln!(out, "  anisotropy: {LAYER_ANISOTROPY},").unwrap();
    writeln!(out, "  anisotropyStrength: {LAYER_ANISOTROPY_STRENGTH},").unwrap();
    writeln!(out, "  iridescence: {LAYER_IRIDESCENCE},").unwrap();
    writeln!(out, "  iridescenceThickness: {LAYER_IRIDESCENCE_THICKNESS},").unwrap();
    writeln!(out, "  sheenColor: {LAYER_SHEEN_COLOR},").unwrap();
    writeln!(out, "  sheenRoughness: {LAYER_SHEEN_ROUGHNESS},").unwrap();
    writeln!(out, "  transmission: {LAYER_TRANSMISSION},").unwrap();
    writeln!(out, "  thickness: {LAYER_THICKNESS},").unwrap();
    writeln!(out, "  layers: {LAYER_MAPS},").unwrap();
    writeln!(out, "}} as const\n").unwrap();
    writeln!(out, "/** What a mesh's pictures scale, in an instance's `finish`. */").unwrap();
    writeln!(out, "export const Finish = {{ roughness: {FINISH_ROUGHNESS}, metalness: {FINISH_METALNESS}, coat: {FINISH_COAT}, coatRoughness: {FINISH_COAT_ROUGHNESS} }} as const\n").unwrap();
    writeln!(out, "/** Floats an instance. */").unwrap();
    writeln!(out, "export const INSTANCE_FLOATS = {INSTANCE_FLOATS}\nexport const INSTANCE_HEADER = {INSTANCE_HEADER}\n").unwrap();
    writeln!(out, "/** Where each field of an instance starts in its row, in floats: what reads a row back reads by these. */").unwrap();
    writeln!(out, "export const InstanceOffsets = {{\n{}}} as const\n", offsets(Instance::FIELDS)).unwrap();

    writeln!(out, "/** A thing, as corte-space reads it: a row of floats. */").unwrap();
    writeln!(out, "export interface Instance {{").unwrap();
    for field in Instance::FIELDS {
        out.push_str(&tsdoc(field.doc, "  "));
        let floats = field.size / 4;
        let ty = if floats == 1 { "number".to_string() } else { format!("readonly [{}]", vec!["number"; floats].join(", ")) };
        writeln!(out, "  readonly {}: {ty}", camel(field.name)).unwrap();
    }
    writeln!(out, "}}\n").unwrap();

    writeln!(out, "/** Writes `instance` into `rows` as the `index`th. */").unwrap();
    writeln!(out, "export const writeInstance = (rows: Float32Array, index: number, instance: Instance): void => {{").unwrap();
    writeln!(out, "  const at = index * INSTANCE_FLOATS").unwrap();
    for field in Instance::FIELDS {
        let (name, at) = (camel(field.name), field.offset / 4);
        if field.size == 4 {
            writeln!(out, "  rows[at + {at}] = instance.{name}").unwrap();
        } else {
            writeln!(out, "  rows.set(instance.{name}, at + {at})").unwrap();
        }
    }
    writeln!(out, "}}").unwrap();
    out
}

#[test]
fn typescript_is_current() {
    let written = typescript();
    let file = Path::new(FILE);
    if std::fs::read_to_string(file).ok().as_deref() != Some(written.as_str()) {
        std::fs::create_dir_all(file.parent().expect("a folder")).expect("the folder for the TypeScript");
        std::fs::write(file, &written).expect("the TypeScript written");
        panic!("packages/space/src/internal/generated/space-native.ts was out of date with this crate's types, and is written again: commit it");
    }
}
