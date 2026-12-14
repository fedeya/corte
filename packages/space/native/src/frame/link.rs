//! Links a film's own WGSL declarations into a program's module.
//!
//! A film declares functions, structs, constants and aliases once and lists them
//! in `uses`. Each module receives only the declarations its blocks reach, so an
//! unused one costs nothing, and a shadow pass never sees a declaration that
//! reads a camera. The renderer's own module-scope names would otherwise share
//! a namespace with the film's: every name the film declares is renamed in the
//! film's code alone, never in corte's.
use serde::Deserialize;
use std::collections::{HashMap, HashSet};
use std::ops::Range;

/// Corte's own templates never declare a name with this prefix.
pub(super) const PREFIX: &str = "film_own_";

#[derive(Deserialize, Clone)]
pub(super) struct Declaration {
    pub(super) name: String,
    pub(super) wgsl: String,
}

struct Token {
    range: Range<usize>,
    // A member after a dot, a struct field or an attribute's name or argument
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
            let mut next = i;
            while next < bytes.len() && bytes[next].is_ascii_whitespace() {
                next += 1;
            }
            let field = fields == Some(depth) && bytes.get(next) == Some(&b':');
            let renamed = before != b'.' && before != b'@' && attribute.is_none() && !field;
            if before == b'@' {
                attribute = Some(parens);
            }
            tokens.push(Token { range: start..i, renamed });
            before = b'a';
            // An attribute without arguments ends with its name.
            if attribute == Some(parens) && bytes.get(next) != Some(&b'(') {
                attribute = None;
            }
            continue;
        }
        match c {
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

/// The film's names a piece of code refers to.
fn references<'a>(code: &str, names: &HashSet<&'a str>) -> HashSet<&'a str> {
    identifiers(code)
        .into_iter()
        .filter(|token| token.renamed)
        .filter_map(|token| names.get(&code[token.range]).copied())
        .collect()
}

/// The code with each of the film's names given its linked spelling.
pub(super) fn rename(code: &str, names: &HashSet<&str>) -> String {
    let mut out = String::with_capacity(code.len());
    let mut last = 0;
    for token in identifiers(code) {
        let word = &code[token.range.clone()];
        if token.renamed && names.contains(word) {
            out.push_str(&code[last..token.range.start]);
            out.push_str(PREFIX);
            out.push_str(word);
            last = token.range.end;
        }
    }
    out.push_str(&code[last..]);
    out
}

/// The declarations, in the order given, that these blocks reach directly or
/// through one another.
pub(super) fn reached<'a>(declarations: &'a [Declaration], blocks: &[&str]) -> Vec<&'a Declaration> {
    if declarations.is_empty() {
        return Vec::new();
    }
    let names: HashSet<&str> = declarations.iter().map(|d| d.name.as_str()).collect();
    let by_name: HashMap<&str, &Declaration> = declarations.iter().map(|d| (d.name.as_str(), d)).collect();
    let mut seen: HashSet<&str> = HashSet::new();
    let mut queue: Vec<&str> = blocks.iter().flat_map(|code| references(code, &names)).collect();
    while let Some(name) = queue.pop() {
        if seen.insert(name) {
            let declaration = by_name[name];
            queue.extend(references(&declaration.wgsl, &names).into_iter().filter(|n| *n != name));
        }
    }
    declarations.iter().filter(|d| seen.contains(d.name.as_str())).collect()
}

/// A compiler message in the film's own names.
pub(super) fn unrenamed(reason: &str) -> String {
    reason.replace(PREFIX, "")
}

/// Why these declarations can't be linked, if they can't.
pub(super) fn check(declarations: &[Declaration]) -> Option<String> {
    let mut names = HashSet::new();
    for declaration in declarations {
        if !names.insert(declaration.name.as_str()) {
            return Some(format!("Two declarations are named {}. Rename one of them", declaration.name));
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn declaration(name: &str, wgsl: &str) -> Declaration {
        Declaration { name: name.into(), wgsl: wgsl.into() }
    }

    #[test]
    fn renames_references_but_not_members_fields_or_attributes() {
        let names: HashSet<&str> = ["noise", "color", "Field", "position"].into_iter().collect();
        let code = "struct Field { color: f32, noise: f32 }
fn noise(p: vec2f) -> Field { // noise in a comment
  let color = surface.color * noise(p).noise; /* color */
  return Field(color, 1e-3);
}
@must_use fn other(@builtin(position) position: vec4f) {}";
        let renamed = rename(code, &names);
        assert_eq!(
            renamed,
            "struct film_own_Field { color: f32, noise: f32 }
fn film_own_noise(p: vec2f) -> film_own_Field { // noise in a comment
  let film_own_color = surface.color * film_own_noise(p).noise; /* color */
  return film_own_Field(film_own_color, 1e-3);
}
@must_use fn other(@builtin(position) film_own_position: vec4f) {}"
        );
        assert_eq!(renamed.lines().count(), code.lines().count());
    }

    #[test]
    fn links_only_what_the_blocks_reach() {
        let declarations = [
            declaration("hash", "fn hash(p: vec2u) -> f32 { return f32(p.x ^ p.y); }"),
            declaration("noise", "fn noise(p: vec2f) -> f32 { return hash(vec2u(p)); }"),
            declaration("unused", "fn unused() -> f32 { return noise(vec2f(0.0)); }"),
        ];
        let names = |blocks: &[&str]| reached(&declarations, blocks).iter().map(|d| d.name.clone()).collect::<Vec<_>>();
        assert_eq!(names(&["surface.roughness = noise(input.uv);"]), ["hash", "noise"]);
        assert_eq!(names(&["surface.roughness = 0.5; // noise(input.uv)"]), Vec::<String>::new());
        // A local that shadows a declaration is renamed with it, so linking it is harmless.
        assert_eq!(names(&["let noise = 1.0;", "x.hash = 2.0;"]), ["hash", "noise"]);
        assert_eq!(names(&["x.hash = 2.0;"]), Vec::<String>::new());
    }

    #[test]
    fn reports_two_declarations_with_one_name() {
        let twice = [declaration("hash", "fn hash() {}"), declaration("hash", "fn hash() -> f32 { return 1.0; }")];
        assert!(check(&twice).unwrap().contains("Two declarations are named hash"));
    }
}
