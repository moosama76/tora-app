//! Pure safe Rust Garland-Heckbert Quadric Error Metric (QEM) mesh simplifier.
//! Deterministic tie-breaking, boundary/UV-seam preservation, normal-flip guard,
//! and skin-weight blending/renormalization.
use super::{PrimitiveData, SceneModel, Vertex, normalize_or_up};
use std::cmp::Ordering;
use std::collections::{BinaryHeap, HashMap, HashSet};

#[derive(Clone, Copy, Default)]
struct Quadric([f64; 10]);

impl Quadric {
    fn from_plane(a: f64, b: f64, c: f64, d: f64, weight: f64) -> Self {
        Self([
            a * a * weight,
            a * b * weight,
            a * c * weight,
            a * d * weight,
            b * b * weight,
            b * c * weight,
            b * d * weight,
            c * c * weight,
            c * d * weight,
            d * d * weight,
        ])
    }

    fn add(&mut self, other: &Self) {
        for i in 0..10 {
            self.0[i] += other.0[i];
        }
    }

    fn sum(&self, other: &Self) -> Self {
        let mut out = *self;
        out.add(other);
        out
    }

    fn eval(&self, p: [f64; 3]) -> f64 {
        let [x, y, z] = p;
        let q = &self.0;
        let v = q[0] * x * x
            + 2.0 * q[1] * x * y
            + 2.0 * q[2] * x * z
            + 2.0 * q[3] * x
            + q[4] * y * y
            + 2.0 * q[5] * y * z
            + 2.0 * q[6] * y
            + q[7] * z * z
            + 2.0 * q[8] * z
            + q[9];
        v.max(0.0)
    }

    fn optimal_pos(&self, p0: [f64; 3], p1: [f64; 3]) -> ([f64; 3], f64) {
        let q = &self.0;
        // 3x3 symmetric upper block A * x = -b
        let a00 = q[0];
        let a01 = q[1];
        let a02 = q[2];
        let a11 = q[4];
        let a12 = q[5];
        let a22 = q[7];
        let c00 = a11 * a22 - a12 * a12;
        let c01 = a02 * a12 - a01 * a22;
        let c02 = a01 * a12 - a02 * a11;
        let det = a00 * c00 + a01 * c01 + a02 * c02;
        let mid = [
            (p0[0] + p1[0]) * 0.5,
            (p0[1] + p1[1]) * 0.5,
            (p0[2] + p1[2]) * 0.5,
        ];
        let mut best_p = mid;
        let mut best_e = self.eval(mid);
        for cand in [p0, p1] {
            let e = self.eval(cand);
            if e < best_e {
                best_e = e;
                best_p = cand;
            }
        }
        if det.abs() > 1e-10 {
            let c11 = a00 * a22 - a02 * a02;
            let c12 = a01 * a02 - a00 * a12;
            let c22 = a00 * a11 - a01 * a01;
            let bx = -q[3];
            let by = -q[6];
            let bz = -q[8];
            let x = (c00 * bx + c01 * by + c02 * bz) / det;
            let y = (c01 * bx + c11 * by + c12 * bz) / det;
            let z = (c02 * bx + c12 * by + c22 * bz) / det;
            if x.is_finite() && y.is_finite() && z.is_finite() {
                // Reject wild extrapolations far from the edge segment
                let edge_len = ((p1[0] - p0[0]).powi(2)
                    + (p1[1] - p0[1]).powi(2)
                    + (p1[2] - p0[2]).powi(2))
                .sqrt()
                .max(1e-6);
                let dist_mid = ((x - mid[0]).powi(2)
                    + (y - mid[1]).powi(2)
                    + (z - mid[2]).powi(2))
                .sqrt();
                if dist_mid <= edge_len * 2.0 {
                    let cand = [x, y, z];
                    let e = self.eval(cand);
                    if e < best_e {
                        best_e = e;
                        best_p = cand;
                    }
                }
            }
        }
        (best_p, best_e)
    }
}

#[derive(Clone, Copy)]
struct EdgeCandidate {
    cost: f64,
    u: usize,
    v: usize,
    ver_u: u32,
    ver_v: u32,
    target: [f64; 3],
}

impl PartialEq for EdgeCandidate {
    fn eq(&self, other: &Self) -> bool {
        self.cost.to_bits() == other.cost.to_bits() && self.u == other.u && self.v == other.v
    }
}
impl Eq for EdgeCandidate {}

impl Ord for EdgeCandidate {
    fn cmp(&self, other: &Self) -> Ordering {
        // Min-heap by cost, deterministic tie-break on vertex indices
        other
            .cost
            .total_cmp(&self.cost)
            .then_with(|| other.u.cmp(&self.u))
            .then_with(|| other.v.cmp(&self.v))
    }
}
impl PartialOrd for EdgeCandidate {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

fn tri_normal_area(p0: [f64; 3], p1: [f64; 3], p2: [f64; 3]) -> Option<([f64; 3], f64)> {
    let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
    let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
    let cx = e1[1] * e2[2] - e1[2] * e2[1];
    let cy = e1[2] * e2[0] - e1[0] * e2[2];
    let cz = e1[0] * e2[1] - e1[1] * e2[0];
    let len = (cx * cx + cy * cy + cz * cz).sqrt();
    if !len.is_finite() || len <= 1e-12 {
        return None;
    }
    Some(([cx / len, cy / len, cz / len], 0.5 * len))
}

fn skin_similarity(a: &Vertex, b: &Vertex) -> f32 {
    let (Some(ja), Some(wa), Some(jb), Some(wb)) = (a.joints, a.weights, b.joints, b.weights) else {
        return 1.0;
    };
    let mut dot = 0.0_f32;
    for i in 0..4 {
        for j in 0..4 {
            if ja[i] == jb[j] {
                dot += wa[i] * wb[j];
            }
        }
    }
    dot
}

fn blend_skin(a: &Vertex, b: &Vertex, t: f32) -> (Option<[u16; 4]>, Option<[f32; 4]>) {
    let (Some(ja), Some(wa), Some(jb), Some(wb)) = (a.joints, a.weights, b.joints, b.weights) else {
        return (a.joints, a.weights);
    };
    let mut acc: Vec<(u16, f32)> = Vec::with_capacity(8);
    let mut add = |joint: u16, weight: f32| {
        if weight <= 0.0 {
            return;
        }
        if let Some(slot) = acc.iter_mut().find(|(j, _)| *j == joint) {
            slot.1 += weight;
        } else {
            acc.push((joint, weight));
        }
    };
    for i in 0..4 {
        add(ja[i], wa[i] * (1.0 - t));
        add(jb[i], wb[i] * t);
    }
    acc.sort_by(|x, y| y.1.total_cmp(&x.1).then_with(|| x.0.cmp(&y.0)));
    acc.truncate(4);
    let mut joints = [0_u16; 4];
    let mut weights = [0.0_f32; 4];
    let sum: f32 = acc.iter().map(|(_, w)| *w).sum();
    if sum > 1e-8 {
        for (i, (j, w)) in acc.into_iter().enumerate() {
            joints[i] = j;
            weights[i] = w / sum;
        }
    } else {
        weights[0] = 1.0;
    }
    (Some(joints), Some(weights))
}

fn lerp_vertex(a: &Vertex, b: &Vertex, target: [f64; 3]) -> Vertex {
    let d0 = ((target[0] - a.pos[0] as f64).powi(2)
        + (target[1] - a.pos[1] as f64).powi(2)
        + (target[2] - a.pos[2] as f64).powi(2))
    .sqrt();
    let d1 = ((target[0] - b.pos[0] as f64).powi(2)
        + (target[1] - b.pos[1] as f64).powi(2)
        + (target[2] - b.pos[2] as f64).powi(2))
    .sqrt();
    let t = if d0 + d1 > 1e-12 {
        (d0 / (d0 + d1)).clamp(0.0, 1.0) as f32
    } else {
        0.5
    };
    let normal = match (a.normal, b.normal) {
        (Some(na), Some(nb)) => Some(normalize_or_up([
            na[0] + (nb[0] - na[0]) * t,
            na[1] + (nb[1] - na[1]) * t,
            na[2] + (nb[2] - na[2]) * t,
        ])),
        (Some(na), None) => Some(na),
        (None, Some(nb)) => Some(nb),
        (None, None) => None,
    };
    let uv = match (a.uv, b.uv) {
        (Some(ua), Some(ub)) => Some([ua[0] + (ub[0] - ua[0]) * t, ua[1] + (ub[1] - ua[1]) * t]),
        (Some(ua), None) => Some(ua),
        (None, Some(ub)) => Some(ub),
        (None, None) => None,
    };
    let color = match (a.color, b.color) {
        (Some(ca), Some(cb)) => Some([
            ca[0] + (cb[0] - ca[0]) * t,
            ca[1] + (cb[1] - ca[1]) * t,
            ca[2] + (cb[2] - ca[2]) * t,
            ca[3] + (cb[3] - ca[3]) * t,
        ]),
        (Some(ca), None) => Some(ca),
        (None, Some(cb)) => Some(cb),
        (None, None) => None,
    };
    let (joints, weights) = blend_skin(a, b, t);
    Vertex {
        pos: [target[0] as f32, target[1] as f32, target[2] as f32],
        normal,
        uv,
        color,
        joints,
        weights,
    }
}

pub(super) fn simplify_primitive(
    prim: &mut PrimitiveData,
    target_triangles: usize,
    max_error_sq: Option<f64>,
) -> (usize, usize) {
    let orig_tris = prim.indices.len() / 3;
    if orig_tris <= target_triangles.max(4) || prim.vertices.len() <= 4 {
        return (orig_tris, orig_tris);
    }

    let vcount = prim.vertices.len();
    let mut verts = prim.vertices.clone();
    let mut alive_v = vec![true; vcount];
    let mut versions = vec![0_u32; vcount];
    let mut quadrics = vec![Quadric::default(); vcount];

    let mut tris: Vec<[usize; 3]> = prim
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|&[a, b, c]| [a as usize, b as usize, c as usize])
        .collect();
    let mut alive_t = vec![true; tris.len()];
    let mut vert_tris: Vec<Vec<usize>> = vec![Vec::new(); vcount];
    let mut edge_counts: HashMap<(usize, usize), u32> = HashMap::new();

    for (ti, &[a, b, c]) in tris.iter().enumerate() {
        vert_tris[a].push(ti);
        vert_tris[b].push(ti);
        vert_tris[c].push(ti);
        for (e0, e1) in [(a, b), (b, c), (c, a)] {
            let key = if e0 < e1 { (e0, e1) } else { (e1, e0) };
            *edge_counts.entry(key).or_insert(0) += 1;
        }
        let pa = [verts[a].pos[0] as f64, verts[a].pos[1] as f64, verts[a].pos[2] as f64];
        let pb = [verts[b].pos[0] as f64, verts[b].pos[1] as f64, verts[b].pos[2] as f64];
        let pc = [verts[c].pos[0] as f64, verts[c].pos[1] as f64, verts[c].pos[2] as f64];
        if let Some((n, area)) = tri_normal_area(pa, pb, pc) {
            let d = -(n[0] * pa[0] + n[1] * pa[1] + n[2] * pa[2]);
            let q = Quadric::from_plane(n[0], n[1], n[2], d, area.max(1e-8));
            quadrics[a].add(&q);
            quadrics[b].add(&q);
            quadrics[c].add(&q);
        }
    }

    // Detect UV / attribute seam vertices (multiple distinct vertex records at the same 3D point)
    let mut pos_groups: HashMap<[i32; 3], u32> = HashMap::new();
    for v in &verts {
        let k = [
            (v.pos[0] * 10_000.0).round() as i32,
            (v.pos[1] * 10_000.0).round() as i32,
            (v.pos[2] * 10_000.0).round() as i32,
        ];
        *pos_groups.entry(k).or_insert(0) += 1;
    }
    let mut seam_v = vec![false; vcount];
    for (i, v) in verts.iter().enumerate() {
        let k = [
            (v.pos[0] * 10_000.0).round() as i32,
            (v.pos[1] * 10_000.0).round() as i32,
            (v.pos[2] * 10_000.0).round() as i32,
        ];
        if pos_groups.get(&k).copied().unwrap_or(0) > 1 {
            seam_v[i] = true;
        }
    }

    // Add strong boundary plane quadrics along open mesh edges so boundaries hold silhouette
    let mut boundary_v = vec![false; vcount];
    for (ti, &[a, b, c]) in tris.iter().enumerate() {
        let _ = ti;
        let pa = [verts[a].pos[0] as f64, verts[a].pos[1] as f64, verts[a].pos[2] as f64];
        let pb = [verts[b].pos[0] as f64, verts[b].pos[1] as f64, verts[b].pos[2] as f64];
        let pc = [verts[c].pos[0] as f64, verts[c].pos[1] as f64, verts[c].pos[2] as f64];
        let Some((tn, _)) = tri_normal_area(pa, pb, pc) else {
            continue;
        };
        for (u, v, pu, pv) in [(a, b, pa, pb), (b, c, pb, pc), (c, a, pc, pa)] {
            let key = if u < v { (u, v) } else { (v, u) };
            if edge_counts.get(&key).copied().unwrap_or(0) == 1 {
                boundary_v[u] = true;
                boundary_v[v] = true;
                let e = [pv[0] - pu[0], pv[1] - pu[1], pv[2] - pu[2]];
                let bn = [
                    e[1] * tn[2] - e[2] * tn[1],
                    e[2] * tn[0] - e[0] * tn[2],
                    e[0] * tn[1] - e[1] * tn[0],
                ];
                let blen = (bn[0] * bn[0] + bn[1] * bn[1] + bn[2] * bn[2]).sqrt();
                if blen > 1e-12 {
                    let bn = [bn[0] / blen, bn[1] / blen, bn[2] / blen];
                    let d = -(bn[0] * pu[0] + bn[1] * pu[1] + bn[2] * pu[2]);
                    let bq = Quadric::from_plane(bn[0], bn[1], bn[2], d, blen * 50.0);
                    quadrics[u].add(&bq);
                    quadrics[v].add(&bq);
                }
            }
        }
    }

    let make_candidate = |u: usize,
                          v: usize,
                          verts: &[Vertex],
                          quadrics: &[Quadric],
                          versions: &[u32],
                          boundary_v: &[bool],
                          seam_v: &[bool]|
     -> Option<EdgeCandidate> {
        let (u, v) = if u < v { (u, v) } else { (v, u) };
        if u == v {
            return None;
        }
        // Protect UV/normal seams and incompatible skin clusters
        if seam_v[u] != seam_v[v] {
            return None;
        }
        if prim.has_skin && skin_similarity(&verts[u], &verts[v]) < 0.5 {
            return None;
        }
        let q = quadrics[u].sum(&quadrics[v]);
        let pu = [verts[u].pos[0] as f64, verts[u].pos[1] as f64, verts[u].pos[2] as f64];
        let pv = [verts[v].pos[0] as f64, verts[v].pos[1] as f64, verts[v].pos[2] as f64];
        let (target, mut cost) = if boundary_v[u] && !boundary_v[v] {
            (pu, q.eval(pu))
        } else if boundary_v[v] && !boundary_v[u] {
            (pv, q.eval(pv))
        } else {
            q.optimal_pos(pu, pv)
        };
        if seam_v[u] && seam_v[v] {
            // Mild penalty for collapsing along seams to prefer interior collapses first
            cost = cost * 4.0 + 1e-9;
        }
        Some(EdgeCandidate {
            cost,
            u,
            v,
            ver_u: versions[u],
            ver_v: versions[v],
            target,
        })
    };

    let mut heap = BinaryHeap::with_capacity(edge_counts.len());
    for &(u, v) in edge_counts.keys() {
        if let Some(cand) = make_candidate(u, v, &verts, &quadrics, &versions, &boundary_v, &seam_v) {
            heap.push(cand);
        }
    }

    let mut active_tris = orig_tris;
    let target = target_triangles.max(4);
    let mut visited_neighbors = HashSet::new();

    while active_tris > target {
        let Some(cand) = heap.pop() else {
            break;
        };
        if !alive_v[cand.u]
            || !alive_v[cand.v]
            || versions[cand.u] != cand.ver_u
            || versions[cand.v] != cand.ver_v
        {
            continue;
        }
        if let Some(limit) = max_error_sq
            && cand.cost > limit
        {
            break;
        }

        // Verify collapse won't flip normals of surviving incident triangles
        let mut flipped = false;
        for &v_check in &[cand.u, cand.v] {
            for &ti in &vert_tris[v_check] {
                if !alive_t[ti] {
                    continue;
                }
                let t = tris[ti];
                let has_u = t.contains(&cand.u);
                let has_v = t.contains(&cand.v);
                if has_u && has_v {
                    continue;
                }
                let p_old = [
                    [verts[t[0]].pos[0] as f64, verts[t[0]].pos[1] as f64, verts[t[0]].pos[2] as f64],
                    [verts[t[1]].pos[0] as f64, verts[t[1]].pos[1] as f64, verts[t[1]].pos[2] as f64],
                    [verts[t[2]].pos[0] as f64, verts[t[2]].pos[1] as f64, verts[t[2]].pos[2] as f64],
                ];
                let p_new = [
                    if t[0] == cand.u || t[0] == cand.v { cand.target } else { p_old[0] },
                    if t[1] == cand.u || t[1] == cand.v { cand.target } else { p_old[1] },
                    if t[2] == cand.u || t[2] == cand.v { cand.target } else { p_old[2] },
                ];
                if let (Some((n0, _)), Some((n1, _))) =
                    (tri_normal_area(p_old[0], p_old[1], p_old[2]), tri_normal_area(p_new[0], p_new[1], p_new[2]))
                {
                    if n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2] < 0.2 {
                        flipped = true;
                        break;
                    }
                } else {
                    flipped = true;
                    break;
                }
            }
            if flipped {
                break;
            }
        }
        if flipped {
            continue;
        }

        // Perform collapse: merge cand.v into cand.u
        let merged = lerp_vertex(&verts[cand.u], &verts[cand.v], cand.target);
        verts[cand.u] = merged;
        quadrics[cand.u] = quadrics[cand.u].sum(&quadrics[cand.v]);
        boundary_v[cand.u] = boundary_v[cand.u] || boundary_v[cand.v];
        seam_v[cand.u] = seam_v[cand.u] || seam_v[cand.v];
        alive_v[cand.v] = false;
        versions[cand.u] = versions[cand.u].wrapping_add(1);

        // Rewrite triangles touching cand.v
        let moved_tris = std::mem::take(&mut vert_tris[cand.v]);
        for ti in moved_tris {
            if !alive_t[ti] {
                continue;
            }
            for slot in &mut tris[ti] {
                if *slot == cand.v {
                    *slot = cand.u;
                }
            }
            let [a, b, c] = tris[ti];
            if a == b || b == c || a == c {
                alive_t[ti] = false;
                active_tris = active_tris.saturating_sub(1);
            } else {
                vert_tris[cand.u].push(ti);
            }
        }
        vert_tris[cand.u].retain(|&ti| alive_t[ti]);

        // Re-evaluate all edges incident to cand.u
        visited_neighbors.clear();
        for &ti in &vert_tris[cand.u] {
            for &nbr in &tris[ti] {
                if nbr != cand.u && alive_v[nbr] && visited_neighbors.insert(nbr)
                    && let Some(next_cand) =
                        make_candidate(cand.u, nbr, &verts, &quadrics, &versions, &boundary_v, &seam_v)
                {
                    heap.push(next_cand);
                }
            }
        }
    }

    // Compact surviving vertices & triangles deterministically
    let mut remap = vec![u32::MAX; vcount];
    let mut out_verts = Vec::new();
    let mut out_indices = Vec::with_capacity(active_tris * 3);
    for (ti, &[a, b, c]) in tris.iter().enumerate() {
        if !alive_t[ti] || a == b || b == c || a == c {
            continue;
        }
        for v in [a, b, c] {
            let idx = if remap[v] != u32::MAX {
                remap[v]
            } else {
                let id = out_verts.len() as u32;
                remap[v] = id;
                out_verts.push(verts[v].clone());
                id
            };
            out_indices.push(idx);
        }
    }
    let after_tris = out_indices.len() / 3;
    if after_tris >= 4 && after_tris < orig_tris {
        prim.vertices = out_verts;
        prim.indices = out_indices;
        (orig_tris, after_tris)
    } else {
        (orig_tris, orig_tris)
    }
}

pub(super) fn simplify_scene_model(
    model: &mut SceneModel,
    target_triangles: u32,
    max_geometric_error_ratio: Option<f32>,
) -> (u32, u32) {
    let mut total_before = 0_usize;
    let mut bmin = [f32::INFINITY; 3];
    let mut bmax = [f32::NEG_INFINITY; 3];
    for mesh in &model.meshes {
        for prim in &mesh.primitives {
            total_before += prim.indices.len() / 3;
            for v in &prim.vertices {
                for c in 0..3 {
                    bmin[c] = bmin[c].min(v.pos[c]);
                    bmax[c] = bmax[c].max(v.pos[c]);
                }
            }
        }
    }
    let target_total = (target_triangles as usize).max(4);
    if total_before <= target_total {
        return (total_before as u32, total_before as u32);
    }
    let diag = ((bmax[0] - bmin[0]).powi(2)
        + (bmax[1] - bmin[1]).powi(2)
        + (bmax[2] - bmin[2]).powi(2))
    .sqrt()
    .max(1e-4) as f64;
    let max_error_sq = max_geometric_error_ratio.map(|r| {
        let e = (r.max(1e-6) as f64) * diag;
        e * e
    });
    let ratio = target_total as f64 / total_before as f64;
    let mut total_after = 0_usize;
    for mesh in &mut model.meshes {
        for prim in &mut mesh.primitives {
            let p_tris = prim.indices.len() / 3;
            let p_target = ((p_tris as f64 * ratio).round() as usize).max(4);
            let (_, after) = simplify_primitive(prim, p_target, max_error_sq);
            total_after += after;
        }
    }
    (total_before as u32, total_after as u32)
}
