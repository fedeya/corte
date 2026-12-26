//! Plan before allocating the atlas, expanding strips or posing portable triangles.
//! Mesh costs are determined once at upload. Only the number of placements changes.
use super::{portable, triangles};
use crate::layout::Vertex;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy)]
pub(in crate::frame) enum Capacity {
    Portable {
        faces: usize,
    },
    Hardware {
        instances: usize,
        primitives: usize,
        strips: usize,
    },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) enum Input {
    Portable(usize),
    Indexed,
    Split(usize),
    TooLarge(&'static str),
}

impl Input {
    pub(super) fn cost(self) -> Result<usize, &'static str> {
        match self {
            Self::Portable(faces) => Ok(faces),
            Self::Indexed | Self::Split(_) => Ok(1),
            Self::TooLarge(reason) => Err(reason),
        }
    }
}

impl Capacity {
    pub(super) fn new(hardware: bool, limits: &wgpu::Limits) -> Self {
        if !hardware {
            return Self::Portable {
                faces: portable::capacity(limits),
            };
        }
        // wgpu-core 30 also checks the descriptor's vertex_count against
        // max_blas_primitive_count. Split faces have three unshared vertices.
        let primitives = limits.max_blas_primitive_count as usize;
        let strips = (limits.max_buffer_size / size_of::<triangles::Triangle>() as u64)
            .min((primitives / 3) as u64) as usize;
        Self::Hardware {
            instances: limits.max_tlas_instance_count as usize,
            primitives,
            strips,
        }
    }

    pub(super) fn budget(self) -> (usize, &'static str) {
        match self {
            Self::Portable { faces } => (
                faces,
                "Panel shadow geometry exceeds this GPU's storage buffer",
            ),
            Self::Hardware { instances, .. } => {
                (instances, "Too many panel shadow casters for this GPU")
            }
        }
    }

    // Only on overflow: keep all placements of a mesh together, with
    // identical treatment for ties. Neither sibling order, upload order nor
    // changing poses should choose which copies lose their ray shadows.
    pub(super) fn admit(
        self,
        rows: impl Iterator<Item = napi::Result<(usize, Input)>>,
    ) -> napi::Result<HashSet<usize>> {
        let mut totals = HashMap::<usize, usize>::new();
        for row in rows {
            let (mesh, input) = row?;
            if let Ok(cost) = input.cost() {
                let total = totals.entry(mesh).or_default();
                *total = total.saturating_add(cost);
            }
        }
        let mut groups = totals.into_iter().collect::<Vec<_>>();
        groups.sort_unstable_by_key(|&(_, cost)| cost);
        let mut keep = HashSet::new();
        let (mut remaining, _) = self.budget();
        for tier in groups.chunk_by(|a, b| a.1 == b.1) {
            let cost = tier[0].1;
            if cost <= remaining / tier.len() {
                remaining -= cost * tier.len();
                keep.extend(tier.iter().map(|&(mesh, _)| mesh));
            }
        }
        Ok(keep)
    }

    pub(super) fn input(self, vertices: &[Vertex], indices: &[u32]) -> Input {
        let faces = indices.len() / 3;
        let Self::Hardware {
            primitives, strips, ..
        } = self
        else {
            return if faces <= self.budget().0 {
                Input::Portable(faces)
            } else {
                Input::TooLarge(self.budget().1)
            };
        };
        let large = Input::TooLarge("Panel caster exceeds this GPU's triangle or vertex limit");
        if faces > primitives {
            return large;
        }
        let mut count = faces;
        for triangle in triangles::read(vertices, indices) {
            // Every original face contributes at least one triangle. Only
            // split geometry needs to fit the unindexed strip buffer.
            let extra = triangles::pieces(triangle) - 1;
            if extra > 0 {
                if extra > strips.saturating_sub(count) {
                    return Input::TooLarge(
                        "Panel shadow triangles exceed this GPU's limit after splitting thin faces",
                    );
                }
                count += extra;
            }
        }
        if count > faces {
            Input::Split(count)
        } else if vertices.len() > primitives {
            large
        } else {
            Input::Indexed
        }
    }
}
