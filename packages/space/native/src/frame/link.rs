//! Links a film's own WGSL declarations into a program's module.
//!
//! A film declares functions, structs, constants and aliases once. A program,
//! and each declaration, names what it calls in `uses`, a record from the name
//! its code calls to a declaration. Each declaration gets a name of its own in
//! the module, so names never meet the renderer's or another declaration's, and
//! code sees only what it lists. Each module receives only the declarations its
//! blocks reach, so an unused one costs nothing, and a shadow pass never sees a
//! declaration that reads a camera.
use serde::Deserialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::ops::Range;

/// Corte's own templates never declare a name with this prefix.
pub(super) const PREFIX: &str = "film_own_";

#[derive(Deserialize, Clone)]
pub(super) struct Declaration {
    /// The name the source declares.
    pub(super) name: String,
    pub(super) wgsl: String,
    /// What its code calls, by the name it calls it, to earlier declarations.
    #[serde(default)]
    pub(super) uses: BTreeMap<String, usize>,
}

/// A declaration's name in the module.
pub(super) fn linked(index: usize, declaration: &Declaration) -> String {
    format!("{PREFIX}{index}_{}", declaration.name)
}

struct Token {
    range: Range<usize>,
    // A member after a dot, a struct field or an attribute's name or symbolic argument
    // keeps its spelling. Everything else refers to a module-scope name or
    // shadows it, and is renamed with it.
    renamed: bool,
}

fn identifiers(code: &str) -> Vec<Token> {
    let bytes = code.as_bytes();
    let mut tokens = Vec::new();
    let mut i = 0;
    // The last significant character before the current token.
    let mut before = b' ';
    let mut depth = 0usize;
    // The brace depth of the struct body being read, if any.
    let mut fields: Option<usize> = None;
    let mut attribute: Option<usize> = None;
    let mut parens = 0usize;
    while i < bytes.len() {
        let c = bytes[i];
        if c == b'/' && bytes.get(i + 1) == Some(&b'/') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if c == b'/' && bytes.get(i + 1) == Some(&b'*') {
            let mut nested = 0;
            while i < bytes.len() {
                if bytes[i] == b'/' && bytes.get(i + 1) == Some(&b'*') {
                    nested += 1;
                    i += 2;
                } else if bytes[i] == b'*' && bytes.get(i + 1) == Some(&b'/') {
                    nested -= 1;
                    i += 2;
                    if nested == 0 {
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            continue;
        }
        if c.is_ascii_digit() || (c == b'.' && bytes.get(i + 1).is_some_and(u8::is_ascii_digit)) {
            while i < bytes.len() {
                let d = bytes[i];
                let exponent = matches!(d, b'e' | b'E' | b'p' | b'P') && matches!(bytes.get(i + 1), Some(b'+' | b'-'));
                if exponent {
                    i += 2;
                } else if d.is_ascii_alphanumeric() || d == b'.' || d == b'_' {
                    i += 1;
                } else {
                    break;
                }
            }
            before = b'0';
            continue;
        }
        if c.is_ascii_alphabetic() || c == b'_' {
            let start = i;
            while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_') {
                i += 1;
            }
            let renamed = before != b'.' && before != b'@' && attribute.is_none();
            // Arguments like @size(N) are expressions and can refer to shared
            // constants. Only symbolic arguments live outside the program's scope.
            if before == b'@' && matches!(&code[start..i], "builtin" | "interpolate" | "diagnostic") {
                attribute = Some(parens);
            }
            tokens.push(Token { range: start..i, renamed });
            before = b'a';
            continue;
        }
        match c {
            // The colon follows the field name, even with intervening comments.
            // Mark the preceding token here, after the scanner has skipped them.
            b':' if fields == Some(depth) => {
                if let Some(field) = tokens.last_mut() {
                    field.renamed = false;
                }
            }
            b'{' => {
                depth += 1;
                if fields.is_none() && tokens.len() >= 2 && is_struct_header(code, &tokens) {
                    fields = Some(depth);
                }
            }
            b'}' => {
                if fields == Some(depth) {
                    fields = None;
                }
                depth = depth.saturating_sub(1);
            }
            b'(' => parens += 1,
            b')' => {
                parens = parens.saturating_sub(1);
                if attribute == Some(parens) {
                    attribute = None;
                }
            }
            _ => {}
        }
        if !c.is_ascii_whitespace() {
            before = c;
        }
        i += 1;
    }
    tokens
}

fn is_struct_header(code: &str, tokens: &[Token]) -> bool {
    let [.., keyword, _name] = tokens else { return false };
    &code[keyword.range.clone()] == "struct"
}

/// The names in scope a piece of code refers to.
fn references<'a, V>(code: &str, scope: &'a BTreeMap<String, V>) -> Vec<&'a V> {
    identifiers(code)
        .into_iter()
        .filter(|token| token.renamed)
        .filter_map(|token| scope.get(&code[token.range]))
        .collect()
}

/// The code with each name in scope given its linked spelling.
pub(super) fn rename(code: &str, scope: &HashMap<&str, String>) -> String {
    let mut out = String::with_capacity(code.len());
    let mut last = 0;
    for token in identifiers(code) {
        if !token.renamed {
            continue;
        }
        if let Some(name) = scope.get(&code[token.range.clone()]) {
            out.push_str(&code[last..token.range.start]);
            out.push_str(name);
            last = token.range.end;
        }
    }
    out.push_str(&code[last..]);
    out
}

/// What blocks see: each name the program uses, linked.
pub(super) fn program_scope<'a>(declarations: &[Declaration], uses: &'a BTreeMap<String, usize>) -> HashMap<&'a str, String> {
    uses.iter().map(|(key, &i)| (key.as_str(), linked(i, &declarations[i]))).collect()
}

/// A declaration's code, with its own name and what it uses linked.
pub(super) fn linked_source(declarations: &[Declaration], index: usize) -> String {
    let declaration = &declarations[index];
    let mut scope: HashMap<&str, String> = declaration.uses.iter().map(|(key, &i)| (key.as_str(), linked(i, &declarations[i]))).collect();
    scope.insert(declaration.name.as_str(), linked(index, declaration));
    rename(&declaration.wgsl, &scope)
}

/// The declarations, by index in dependency order, that these blocks reach
/// directly or through one another.
pub(super) fn reached(declarations: &[Declaration], uses: &BTreeMap<String, usize>, blocks: &[&str]) -> Vec<usize> {
    let mut seen = HashSet::new();
    let mut queue: Vec<usize> = blocks.iter().flat_map(|code| references(code, uses)).copied().collect();
    while let Some(i) = queue.pop() {
        if seen.insert(i) {
            queue.extend(references(&declarations[i].wgsl, &declarations[i].uses).into_iter().copied());
        }
    }
    let mut order: Vec<usize> = seen.into_iter().collect();
    order.sort_unstable();
    order
}

/// A compiler message in the film's own names.
pub(super) fn unrenamed(reason: &str) -> String {
    let mut out = String::with_capacity(reason.len());
    let mut rest = reason;
    while let Some(at) = rest.find(PREFIX) {
        out.push_str(&rest[..at]);
        let after = &rest[at + PREFIX.len()..];
        let digits = after.bytes().take_while(u8::is_ascii_digit).count();
        rest = if digits > 0 && after.as_bytes().get(digits) == Some(&b'_') { &after[digits + 1..] } else { after };
    }
    out.push_str(rest);
    out
}

/// Why these declarations can't be linked, if they can't. A declaration uses
/// only those before it, so the order given is an order to declare them in.
pub(super) fn check(declarations: &[Declaration], uses: &BTreeMap<String, usize>) -> Option<String> {
    for (i, declaration) in declarations.iter().enumerate() {
        if declaration.uses.values().any(|&j| j >= i) {
            return Some(format!("{} uses a declaration listed after it", declaration.name));
        }
    }
    uses.values().any(|&i| i >= declarations.len()).then(|| "uses names a missing declaration".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn declaration(name: &str, wgsl: &str, uses: &[(&str, usize)]) -> Declaration {
        Declaration { name: name.into(), wgsl: wgsl.into(), uses: uses.iter().map(|(k, i)| ((*k).to_owned(), *i)).collect() }
    }

    #[test]
    fn renames_references_but_not_members_fields_or_attributes() {
        let scope: HashMap<&str, String> = ["noise", "color", "Field", "position"].into_iter().map(|n| (n, format!("x_{n}"))).collect();
        let code = "struct Field { color: f32, noise: f32 }
fn noise(p: vec2f) -> Field { // noise in a comment
  let color = surface.color * noise(p).noise; /* color */
  return Field(color, 1e-3);
}
@must_use fn other(@builtin(position) position: vec4f) {}";
        let renamed = rename(code, &scope);
        assert_eq!(
            renamed,
            "struct x_Field { color: f32, noise: f32 }
fn x_noise(p: vec2f) -> x_Field { // noise in a comment
  let x_color = surface.color * x_noise(p).noise; /* color */
  return x_Field(x_color, 1e-3);
}
@must_use fn other(@builtin(position) x_position: vec4f) {}"
        );
        assert_eq!(renamed.lines().count(), code.lines().count());
    }

    #[test]
    fn recognizes_fields_across_nested_and_line_comments() {
        let scope = [("scale", "shared_scale".to_owned())].into();
        let code = "struct Cell { scale /* /* units */ */ // size\n: f32, data: array<f32, scale> }";
        assert_eq!(rename(code, &scope), code.replace("f32, scale>", "f32, shared_scale>"));
    }

    #[test]
    fn links_attribute_expressions_but_leaves_symbolic_arguments_intact() {
        let declarations = [
            declaration("SIZE", "const SIZE = 16;", &[]),
            declaration("Cell", "struct Cell { @align(SIZE) @size(2 * SIZE) value: f32 }", &[("SIZE", 0)]),
        ];
        let program = [("Cell".to_owned(), 1)].into();
        assert_eq!(reached(&declarations, &program, &["var cell: Cell;"]), [0, 1]);
        assert_eq!(
            linked_source(&declarations, 1),
            "struct film_own_1_Cell { @align(film_own_0_SIZE) @size(2 * film_own_0_SIZE) value: f32 }"
        );
        let scope = [("flat", "other".to_owned())].into();
        assert_eq!(rename("@interpolate /* mode */ (flat) @location(flat)", &scope), "@interpolate /* mode */ (flat) @location(other)");
    }

    #[test]
    fn code_sees_only_what_it_lists() {
        let declarations = [
            declaration("hash", "fn hash(p: vec2u) -> f32 { return f32(p.x ^ p.y); }", &[]),
            declaration("noise", "fn noise(p: vec2f) -> f32 { return hash(vec2u(p)); }", &[("hash", 0)]),
            declaration("unused", "fn unused() -> f32 { return noise(vec2f(0.0)); }", &[("noise", 1)]),
        ];
        let program: BTreeMap<String, usize> = [("noise".to_owned(), 1), ("grain".to_owned(), 0)].into();
        let reach = |blocks: &[&str]| reached(&declarations, &program, blocks);
        assert_eq!(reach(&["surface.roughness = noise(input.uv);"]), [0, 1]);
        assert_eq!(reach(&["surface.roughness = 0.5; // noise(input.uv)"]), Vec::<usize>::new());
        // The program lists hash as grain. Calling hash by its own name reaches nothing.
        assert_eq!(reach(&["x.noise = hash(vec2u(1u));"]), Vec::<usize>::new());
        assert_eq!(reach(&["let n = grain(vec2u(1u));"]), [0]);
        assert_eq!(linked_source(&declarations, 1), "fn film_own_1_noise(p: vec2f) -> f32 { return film_own_0_hash(vec2u(p)); }");
        let scope = program_scope(&declarations, &program);
        assert_eq!(rename("grain(p) + noise(q)", &scope), "film_own_0_hash(p) + film_own_1_noise(q)");
    }

    #[test]
    fn two_declarations_with_one_name_stay_apart() {
        let declarations = [
            declaration("hash", "fn hash() -> f32 { return 0.25; }", &[]),
            declaration("hash", "fn hash() -> f32 { return 0.75; }", &[]),
        ];
        assert_eq!(linked_source(&declarations, 1), "fn film_own_1_hash() -> f32 { return 0.75; }");
        assert_eq!(unrenamed("`film_own_1_hash` and film_own_12_noise"), "`hash` and noise");
    }

    #[test]
    fn refuses_a_use_of_what_comes_later() {
        let declarations = [declaration("a", "fn a() {}", &[("b", 1)]), declaration("b", "fn b() {}", &[])];
        assert!(check(&declarations, &BTreeMap::new()).unwrap().contains("a uses a declaration listed after it"));
    }
}
