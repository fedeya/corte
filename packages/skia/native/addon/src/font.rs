use napi::bindgen_prelude::{Either, Uint8Array};
use napi_derive::napi;
use skrifa::{
    FontRef, MetadataProvider,
    attribute::Style,
    instance::Size,
    raw::{ReadError, TableProvider},
    string::StringId,
};
use std::collections::HashMap;

#[napi(object)]
pub struct FontNames {
    pub full: Option<String>,
    pub postscript: Option<String>,
}

fn name(font: &FontRef, id: StringId) -> Option<String> {
    let value = font.localized_strings(id).english_or_first()?.to_string();
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

#[napi]
pub fn font_names(bytes: Uint8Array, index: u32) -> Option<FontNames> {
    let font = FontRef::from_index(&bytes, index).ok()?;
    Some(FontNames {
        full: name(&font, StringId::FULL_NAME),
        postscript: name(&font, StringId::POSTSCRIPT_NAME),
    })
}

#[napi(string_enum)]
pub enum FontProblem {
    Malformed,
    MissingTables,
    NoFamilyName,
    NoCharacterMap,
    NoCharacters,
}

impl From<ReadError> for FontProblem {
    fn from(error: ReadError) -> Self {
        match error {
            ReadError::TableIsMissing(_) => Self::MissingTables,
            _ => Self::Malformed,
        }
    }
}

#[napi(object, object_from_js = false)]
pub struct FontMetrics {
    pub family: String,
    pub weight: u32,
    pub style: String,
    pub advances: HashMap<String, f64>,
    pub ascent: f64,
    pub descent: f64,
    pub covers: Vec<[u32; 2]>,
}

fn metrics(bytes: &[u8]) -> Result<FontMetrics, FontProblem> {
    let font = FontRef::new(bytes)?;
    let units = font.head()?.units_per_em();
    let hhea = font.hhea()?;
    font.hmtx()?;
    font.cmap()?;
    font.name()?;
    if units == 0 || hhea.number_of_h_metrics() == 0 {
        return Err(FontProblem::NoCharacterMap);
    }
    let family = name(&font, StringId::TYPOGRAPHIC_FAMILY_NAME)
        .or_else(|| name(&font, StringId::FAMILY_NAME))
        .ok_or(FontProblem::NoFamilyName)?;
    let em = |value: f32| (f64::from(value) / f64::from(units) * 10_000.).round() / 10_000.;
    let glyphs = font.glyph_metrics(Size::unscaled(), skrifa::instance::LocationRef::default());
    let map = font.charmap();
    if !map.has_map() {
        return Err(FontProblem::NoCharacterMap);
    }
    let mut advances = HashMap::new();
    let mut covers: Vec<[u32; 2]> = Vec::new();
    for (code, glyph) in map.mappings() {
        let Some(character) = char::from_u32(code) else {
            continue;
        };
        let Some(width) = glyphs.advance_width(glyph) else {
            continue;
        };
        if !character.is_control() {
            advances.insert(character.to_string(), em(width));
        }
        match covers.last_mut() {
            Some(range) if range[1] + 1 == code => range[1] = code,
            _ => covers.push([code, code]),
        }
    }
    if advances.is_empty() {
        return Err(FontProblem::NoCharacters);
    }
    let attributes = font.attributes();
    let weight = attributes.weight.value() as u32;
    Ok(FontMetrics {
        family,
        weight: if weight == 0 { 400 } else { weight },
        style: if matches!(attributes.style, Style::Normal) {
            "normal"
        } else {
            "italic"
        }
        .to_owned(),
        advances,
        ascent: em(f32::from(hhea.ascender().to_i16())),
        descent: em(-f32::from(hhea.descender().to_i16())),
        covers,
    })
}

#[napi]
pub fn font_metrics(bytes: Uint8Array) -> Either<FontMetrics, FontProblem> {
    match metrics(&bytes) {
        Ok(metrics) => Either::A(metrics),
        Err(problem) => Either::B(problem),
    }
}
