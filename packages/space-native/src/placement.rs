//! A frozen placement tree in preorder. Each draw starts from the same surface rows,
//! even when it seeks or renders several frames out of order.
use std::ops::Range;

use crate::layout::{Instance, MIRRORED};

type Affine = [f64; 12];
const IDENTITY: Affine = [1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.];

// Match space-math.ts in double precision, including the addition order for translations.
fn compose(parent: &Affine, local: &Affine) -> Affine {
    std::array::from_fn(|index| {
        let column = index % 4;
        let row = index - column;
        let mut sum = if column == 3 { parent[row + 3] } else { 0. };
        for k in 0..3 {
            sum += parent[row + k] * local[k * 4 + column];
        }
        sum
    })
}

fn write([a, b, c, x, d, e, f, y, g, h, i, z]: Affine, surfaces: &mut [Instance]) {
    // Cofactors work even at zero scale. A reflection reverses both normals and winding.
    let nx = [e * i - f * h, -(d * i - f * g), d * h - e * g];
    let mirrored = a * nx[0] + b * nx[1] + c * nx[2] < 0.0;
    let normal = |v: f64| if mirrored { -v as f32 } else { v as f32 };
    for row in surfaces {
        row.model_x = [a as f32, b as f32, c as f32, x as f32];
        row.model_y = [d as f32, e as f32, f as f32, y as f32];
        row.model_z = [g as f32, h as f32, i as f32, z as f32];
        row.normal_x = nx.map(normal);
        row.normal_y = [-(b * i - c * h), a * i - c * g, -(a * h - b * g)].map(normal);
        row.normal_z = [b * f - c * e, -(a * f - c * d), a * e - b * d].map(normal);
        row.flags = ((row.flags as u32 & !MIRRORED) | if mirrored { MIRRORED } else { 0 }) as f32;
    }
}

struct Node {
    depth: usize,
    parent: Affine,
    local: Affine,
    // The next sibling or ancestor's sibling. Leaves own zero or more surface rows.
    end: usize,
    surfaces: Option<Range<usize>>,
}

pub(crate) struct Tree {
    nodes: Vec<Node>,
    rows: usize,
}

fn index(value: f64) -> Result<usize, &'static str> {
    if value < 0. || value >= usize::MAX as f64 || value.fract() != 0. {
        return Err("invalid placement index");
    }
    Ok(value as usize)
}

impl Tree {
    // Each node gives its depth, number of surfaces (-1 for a group), and local placement.
    pub(crate) fn new(data: &[f64]) -> Result<Self, &'static str> {
        let (records, rest) = data.as_chunks::<14>();
        if !rest.is_empty() {
            return Err("incomplete placement tree");
        }
        let mut nodes: Vec<Node> = Vec::with_capacity(records.len());
        let mut ancestors: Vec<(usize, Affine)> = Vec::new();
        let mut rows: usize = 0;
        for (at, &[level, count, local @ ..]) in records.iter().enumerate() {
            let depth = index(level)?;
            if depth > ancestors.len() {
                return Err("missing placement parent");
            }
            for (group, _) in ancestors.drain(depth..) {
                nodes[group].end = at;
            }
            let parent = ancestors.last().map_or(IDENTITY, |(_, matrix)| *matrix);
            let surfaces = if count == -1. {
                ancestors.push((at, compose(&parent, &local)));
                None
            } else {
                let start = rows;
                rows = rows.checked_add(index(count)?).ok_or("too many surfaces")?;
                Some(start..rows)
            };
            nodes.push(Node {
                depth,
                parent,
                local,
                end: at + 1,
                surfaces,
            });
        }
        for (group, _) in ancestors {
            nodes[group].end = nodes.len();
        }
        Ok(Self { nodes, rows })
    }

    // Changes are ordered by node index. A changed ancestor subsumes every change
    // below it, so visit their union once and jump over unchanged sibling branches.
    pub(crate) fn place(&self, rows: &mut [Instance], changes: &[f64]) -> Result<(), &'static str> {
        if rows.len() != self.rows {
            return Err("wrong surface count for placement tree");
        }
        let (mut pending, rest) = changes.as_chunks::<13>();
        if !rest.is_empty() {
            return Err("incomplete placement change");
        }
        let mut parents = Vec::new();
        let mut end = 0;
        while let Some(first) = pending.first() {
            let start = index(first[0])?;
            if start < end {
                return Err("placement changes must be in tree order");
            }
            let root = self.nodes.get(start).ok_or("placement outside the tree")?;
            end = root.end;
            parents.clear();
            for at in start..end {
                let node = &self.nodes[at];
                let local = match pending {
                    [[id, placement @ ..], tail @ ..] if *id == at as f64 => {
                        pending = tail;
                        *placement
                    }
                    _ => node.local,
                };
                parents.truncate(node.depth - root.depth);
                let matrix = compose(parents.last().unwrap_or(&root.parent), &local);
                match &node.surfaces {
                    Some(range) => write(matrix, &mut rows[range.clone()]),
                    None => parents.push(matrix),
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::layout::CASTS_SHADOW;
    use bytemuck::Zeroable;

    fn node(depth: f64, count: f64, x: f64) -> [f64; 14] {
        [depth, count, 1., 0., 0., x, 0., 1., 0., 0., 0., 0., 1., 0.]
    }

    fn change(index: f64, x: f64) -> [f64; 13] {
        [index, 1., 0., 0., x, 0., 1., 0., 0., 0., 0., 1., 0.]
    }

    #[test]
    fn moves_all_surfaces_together_and_preserves_their_other_flags() {
        let mut rows = [Instance::zeroed(); 3];
        rows[1].flags = CASTS_SHADOW as f32;
        let tree = Tree::new(&[node(0., 1., 0.), node(0., 2., 0.)].concat()).unwrap();
        tree.place(
            &mut rows,
            &[1., 0., -3., 0., 1., -2., 0., 0., 2., 0., 0., 4., 3.],
        )
        .unwrap();
        assert_eq!(rows[0].model_x, [0.; 4]);
        for row in &rows[1..] {
            assert_eq!(row.model_x[1], -3.);
            assert_eq!(row.model_y[0], -2.);
            assert_eq!(row.model_z, [0., 0., 4., 3.]);
            assert_eq!(row.normal_x[1], -8.);
            assert_eq!(row.normal_y[0], -12.);
            assert_eq!(row.normal_z[2], 6.);
        }
        assert_eq!(rows[1].flags, (CASTS_SHADOW | MIRRORED) as f32);
        tree.place(
            &mut rows,
            &[1., 0., 0., 0., 0., 0., 3., 0., 0., 0., 0., 4., 0.],
        )
        .unwrap();
        assert_eq!(rows[1].flags, CASTS_SHADOW as f32);
        assert_eq!(rows[1].normal_x, [12., 0., 0.]);
        assert_eq!(rows[2].flags, 0.);
    }

    #[test]
    fn combines_overlapping_changes_and_skips_unchanged_branches() {
        let tree = Tree::new(
            &[
                node(0., -1., 1.),
                node(1., -1., 2.),
                node(2., 1., 3.),
                node(2., 1., 4.),
                node(1., 1., 5.),
                node(0., 1., 6.),
            ]
            .concat(),
        )
        .unwrap();
        let mut rows = [Instance::zeroed(); 4];
        tree.place(&mut rows, &[change(0., 10.), change(2., 30.)].concat())
            .unwrap();
        assert_eq!(rows.map(|r| r.model_x[3]), [42., 16., 15., 0.]);
        let mut rows = [Instance::zeroed(); 4];
        tree.place(&mut rows, &[change(3., 40.), change(5., 60.)].concat())
            .unwrap();
        assert_eq!(rows.map(|r| r.model_x[3]), [0., 43., 0., 60.]);
    }

    #[test]
    fn empty_groups_and_meshes_have_no_rows() {
        let tree =
            Tree::new(&[node(0., -1., 0.), node(0., 0., 0.), node(0., 1., 0.)].concat()).unwrap();
        let mut rows = [Instance::zeroed()];
        tree.place(&mut rows, &[change(0., 1.), change(1., 2.)].concat())
            .unwrap();
        assert_eq!(rows[0].model_x, [0.; 4]);
    }

    #[test]
    fn rejects_invalid_trees_rows_and_changes() {
        assert!(Tree::new(&[0.; 10]).is_err());
        assert!(Tree::new(&[node(0., 1., 0.), node(1., 1., 0.)].concat()).is_err());
        let tree = Tree::new(&[node(0., 0., 0.), node(0., 0., 0.)].concat()).unwrap();
        assert!(tree.place(&mut [Instance::zeroed()], &[]).is_err());
        assert!(tree.place(&mut [], &[0.; 9]).is_err());
        for n in [2., -2., 0.5, f64::NAN, f64::INFINITY] {
            assert!(Tree::new(&node(n, 0., 0.)).is_err());
            assert!(tree.place(&mut [], &change(n, 0.)).is_err());
        }
        for n in [0., 1.] {
            assert!(
                tree.place(&mut [], &[change(1., 0.), change(n, 0.)].concat())
                    .is_err()
            );
        }
    }
}
