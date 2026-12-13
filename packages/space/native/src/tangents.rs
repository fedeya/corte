//! Tangents for meshes whose files don't hold them, made as MikkTSpace makes them: the tangent
//! space Blender, Substance and xNormal bake normal maps against, so a map comes out as it was
//! baked. Its tangents are per corner of a triangle; a vertex whose corners disagree, at a seam
//! or where a texture is mirrored, is split into one vertex for each tangent it has.

use std::collections::HashMap;

use bevy_mikktspace::{Geometry, TangentSpace, generate_tangents};

use std::mem::offset_of;

use crate::layout::{VERTEX_FLOATS, Vertex};

/// Where a vertex's normal, texture coordinates and tangent start among its floats.
const NORMAL: usize = offset_of!(Vertex, normal) / 4;
const UV: usize = offset_of!(Vertex, uv) / 4;
const TANGENT: usize = offset_of!(Vertex, tangent) / 4;

struct Triangles<'a> {
    vertices: &'a [f32],
    indices: &'a [u32],
    /// Each corner's tangent, three a triangle.
    made: Vec<[f32; 4]>,
}

impl Triangles<'_> {
    fn at(&self, face: usize, vert: usize, from: usize) -> usize {
        self.indices[face * 3 + vert] as usize * VERTEX_FLOATS + from
    }
}

impl Geometry for Triangles<'_> {
    fn num_faces(&self) -> usize {
        self.indices.len() / 3
    }

    fn num_vertices_of_face(&self, _face: usize) -> usize {
        3
    }

    fn position(&self, face: usize, vert: usize) -> [f32; 3] {
        let at = self.at(face, vert, 0);
        [self.vertices[at], self.vertices[at + 1], self.vertices[at + 2]]
    }

    fn normal(&self, face: usize, vert: usize) -> [f32; 3] {
        let at = self.at(face, vert, NORMAL);
        [self.vertices[at], self.vertices[at + 1], self.vertices[at + 2]]
    }

    fn tex_coord(&self, face: usize, vert: usize) -> [f32; 2] {
        let at = self.at(face, vert, UV);
        [self.vertices[at], self.vertices[at + 1]]
    }

    fn set_tangent(&mut self, tangent_space: Option<TangentSpace>, face: usize, vert: usize) {
        let [x, y, z, w] = tangent_space.unwrap_or_default().tangent_encoded();
        // MikkTSpace's sign is for `v` growing up the picture; corte's, as glTF's, grows down it.
        self.made[face * 3 + vert] = [x, y, z, -w];
    }
}

/// The mesh's vertices and triangles again, with the tangents MikkTSpace makes for them.
pub(crate) fn made(vertices: &[f32], indices: &[u32]) -> (Vec<f32>, Vec<u32>) {
    let mut triangles = Triangles { vertices, indices, made: vec![[0.0; 4]; indices.len()] };
    // It has no way to fail: its error type has no variants.
    let _ = generate_tangents(&mut triangles);
    let mut out: Vec<f32> = Vec::with_capacity(vertices.len());
    let mut renumbered = Vec::with_capacity(indices.len());
    let mut seen: HashMap<(u32, [u32; 4]), u32> = HashMap::with_capacity(vertices.len() / VERTEX_FLOATS);
    for (corner, &vertex) in indices.iter().enumerate() {
        let tangent = triangles.made[corner];
        let index = *seen.entry((vertex, tangent.map(f32::to_bits))).or_insert_with(|| {
            let from = vertex as usize * VERTEX_FLOATS;
            out.extend_from_slice(&vertices[from..from + TANGENT]);
            out.extend_from_slice(&tangent);
            (out.len() / VERTEX_FLOATS - 1) as u32
        });
        renumbered.push(index);
    }
    (out, renumbered)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A vertex of a square facing +z: `u` across to +x, `v` down to -y, as pictures are painted.
    fn vertex(x: f32, y: f32) -> [f32; VERTEX_FLOATS] {
        let mut vertex = [0.0; VERTEX_FLOATS];
        vertex[..3].copy_from_slice(&[x, y, 0.0]);
        vertex[NORMAL..NORMAL + 3].copy_from_slice(&[0.0, 0.0, 1.0]);
        vertex[UV..UV + 2].copy_from_slice(&[(x + 1.0) / 2.0, (1.0 - y) / 2.0]);
        vertex
    }

    #[test]
    fn a_square_faces_its_pictures_way() {
        let vertices: Vec<f32> = [vertex(-1.0, -1.0), vertex(1.0, -1.0), vertex(1.0, 1.0), vertex(-1.0, 1.0)].concat();
        let (out, indices) = made(&vertices, &[0, 1, 2, 0, 2, 3]);
        assert_eq!(out.len(), 4 * VERTEX_FLOATS, "four corners that agree stay four vertices");
        assert_eq!(indices, vec![0, 1, 2, 0, 2, 3]);
        for vertex in out.chunks_exact(VERTEX_FLOATS) {
            let tangent = &vertex[TANGENT..];
            // `u` grows toward +x, and the picture's top is +y: cross(normal, tangent) times w.
            assert!((tangent[0] - 1.0).abs() < 1e-5 && tangent[1].abs() < 1e-5 && tangent[2].abs() < 1e-5, "{tangent:?}");
            assert_eq!(tangent[3], 1.0);
        }
    }

    #[test]
    fn a_mirrored_picture_splits_its_seam() {
        // Two squares side by side sharing an edge, the right one's picture mirrored across it.
        let mut vertices: Vec<f32> = [vertex(-1.0, -1.0), vertex(1.0, -1.0), vertex(1.0, 1.0), vertex(-1.0, 1.0)].concat();
        for (x, y, u) in [(3.0, -1.0, 0.0), (3.0, 1.0, 0.0)] {
            let mut right = vertex(x, y);
            right[UV] = u;
            vertices.extend_from_slice(&right);
        }
        let (out, _) = made(&vertices, &[0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2]);
        assert!(out.len() > 6 * VERTEX_FLOATS, "the shared edge's vertices split where their tangents differ");
    }
}
