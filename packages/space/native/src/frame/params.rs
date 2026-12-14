//! A program's parameters as its WGSL reads them: a `FilmParams` struct of their fields, loaded
//! from rows of vec4s, one a float or boolean scalar or vector and one a column of a matrix. Whole
//! numbers take two, the low 16 bits of each in the first and the high 16 bits in the second, so
//! every 32-bit value arrives exactly.

use std::fmt::Write;

/// The struct's fields and the lines that load them, and the vec4s they take.
pub(crate) struct Block {
    pub(crate) fields: String,
    pub(crate) load: String,
    pub(crate) slots: usize,
}

const SWIZZLES: [&str; 4] = ["x", "xy", "xyz", "xyzw"];

/// The vec4s a parameter of a WGSL type takes, and how it's read from them: `at(k)` names the
/// parameter's k-th vec4. Nothing for a type a parameter can't be.
fn read(ty: &str, at: &dyn Fn(usize) -> String) -> Option<(usize, String)> {
    let digit = |c: Option<char>| c.and_then(|c| c.to_digit(10)).map(|d| d as usize).filter(|d| (2..=4).contains(d));
    if let Some(rest) = ty.strip_prefix("mat") {
        let mut chars = rest.chars();
        let columns = digit(chars.next())?;
        let rows = (chars.next() == Some('x')).then(|| digit(chars.next())).flatten()?;
        if chars.as_str() != "f" {
            return None;
        }
        let swizzle = SWIZZLES[rows - 1];
        let columns_read: Vec<_> = (0..columns).map(|k| format!("{}.{swizzle}", at(k))).collect();
        return Some((columns, format!("{ty}({})", columns_read.join(", "))));
    }
    let first = at(0);
    // The two halves of whole numbers put back together, as `vector` of `swizzle`.
    let whole = |vector: &str, swizzle: &str| format!("{vector}({first}.{swizzle}) | ({vector}({}.{swizzle}) << {vector}(16u))", at(1));
    match ty {
        "f32" => return Some((1, format!("{first}.x"))),
        "u32" => return Some((2, whole("u32", "x"))),
        "i32" => return Some((2, format!("bitcast<i32>({})", whole("u32", "x")))),
        "bool" => return Some((1, format!("{first}.x != 0.0"))),
        _ => {}
    }
    let rest = ty.strip_prefix("vec")?;
    let mut chars = rest.chars();
    let rows = digit(chars.next())?;
    let swizzle = SWIZZLES[rows - 1];
    match chars.as_str() {
        "f" => Some((1, format!("{first}.{swizzle}"))),
        "u" => Some((2, whole(ty, swizzle))),
        "i" => Some((2, format!("bitcast<{ty}>({})", whole(&format!("vec{rows}u"), swizzle)))),
        "<bool>" => Some((1, format!("{first}.{swizzle} != vec{rows}f(0.0)"))),
        _ => None,
    }
}

/// The vec4s parameters of these types take, all together.
pub(crate) fn slots(params: &[(String, String)]) -> usize {
    params.iter().map(|(_, ty)| read(ty, &|_| String::new()).map_or(1, |(slots, _)| slots)).sum()
}

/// The `FilmParams` fields of `params` and the lines that load each into `p`, its vec4s named by
/// `at` from the first parameter's, or what's wrong with one.
pub(crate) fn block(params: &[(String, String)], at: impl Fn(usize) -> String) -> Result<Block, String> {
    let mut fields = String::new();
    let mut load = String::new();
    let mut slot = 0;
    if params.is_empty() {
        fields.push_str("  unused: f32,\n");
    }
    for (key, ty) in params {
        let (taken, value) = read(ty, &|k| at(slot + k)).ok_or_else(|| format!("{key} is a {ty}, which a parameter can't be"))?;
        writeln!(fields, "  {key}: {ty},").unwrap();
        writeln!(load, "  p.{key} = {value};").unwrap();
        slot += taken;
    }
    Ok(Block { fields, load, slots: slot })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(key, ty)| ((*key).into(), (*ty).into())).collect()
    }

    #[test]
    fn reads_each_kind_from_its_own_slots() {
        let block = block(
            &params(&[("gain", "f32"), ("place", "mat4x4f"), ("seed", "u32"), ("on", "bool"), ("cell", "vec3i"), ("mask", "vec2<bool>"), ("turn", "mat2x3f")]),
            |k| format!("v[{k}]"),
        )
        .unwrap();
        assert_eq!(block.slots, 13);
        assert_eq!(
            block.load,
            "  p.gain = v[0].x;
  p.place = mat4x4f(v[1].xyzw, v[2].xyzw, v[3].xyzw, v[4].xyzw);
  p.seed = u32(v[5].x) | (u32(v[6].x) << u32(16u));
  p.on = v[7].x != 0.0;
  p.cell = bitcast<vec3i>(vec3u(v[8].xyz) | (vec3u(v[9].xyz) << vec3u(16u)));
  p.mask = v[10].xy != vec2f(0.0);
  p.turn = mat2x3f(v[11].xyz, v[12].xyz);
"
        );
        assert_eq!(slots(&params(&[("a", "mat3x3f"), ("b", "vec4f")])), 4);
    }

    #[test]
    fn refuses_a_type_a_parameter_cannot_be() {
        assert!(block(&params(&[("m", "mat4x4i")]), |k| format!("v[{k}]")).is_err());
        assert!(block(&params(&[("m", "vec5f")]), |k| format!("v[{k}]")).is_err());
        assert!(block(&params(&[("m", "f16")]), |k| format!("v[{k}]")).is_err());
    }
}
