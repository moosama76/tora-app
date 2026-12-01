//! Bounded, deterministic, pure-Rust glTF 2.0 binary (.glb) & Wavefront OBJ pipeline.
mod glb;
mod obj;
mod optimize;
mod simplify;

use crate::{
    DELIVERY_BYTES, OptimizeMode, Result, embedded_jpeg_dimensions, err, hash,
    read_source_with_limit, supported_with_color_policy, validate_embedded_png,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

pub const MODEL_MAX_SOURCE_BYTES: u64 = 32 * 1024 * 1024;
pub const MODEL_SOFT_BYTES: usize = 250_000;
pub const MODEL_MAX_TRIANGLES: u32 = 50_000;
pub const MODEL_MAX_VERTICES_PER_PRIMITIVE: usize = 65_535;
pub const MODEL_MAX_NODES: usize = 128;
pub const MODEL_MAX_MATERIALS: usize = 16;
pub const MODEL_MAX_TEXTURES: usize = 8;
pub const MODEL_MAX_TEXTURE_SIDE: u32 = 1024;
pub const MODEL_MAX_DECODED_TEXTURE_BYTES: u64 = 8 * 1024 * 1024;
pub const MODEL_MAX_SKINS: usize = 4;
pub const MODEL_MAX_JOINTS_PER_SKIN: usize = 64;
pub const MODEL_MAX_ANIMATIONS: usize = 16;
pub const MODEL_MAX_KEYFRAMES: usize = 8_192;

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct OptimizeModelOptions {
    pub mode: OptimizeMode,
    pub preserve_geometry: bool,
    pub preserve_resolution: bool,
    pub preserve_named_nodes: Option<bool>,
    pub preserve_nodes: Vec<String>,
    pub max_texture_side: Option<u32>,
    pub target_triangles: Option<u32>,
    pub max_geometric_error: Option<f32>,
    pub target_bytes: Option<usize>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub struct PrepModelOptions {
    pub output_prefix: Option<String>,
    pub mode: OptimizeMode,
    pub preserve_geometry: bool,
    pub preserve_resolution: bool,
    pub preserve_named_nodes: Option<bool>,
    pub preserve_nodes: Vec<String>,
    pub max_texture_side: Option<u32>,
    pub target_triangles: Option<u32>,
    pub target_bytes: Option<usize>,
    pub target_height_meters: Option<f32>,
    pub pivot_mode: Option<String>,
    pub up_axis: Option<String>,
    pub emit_lossless_master: Option<bool>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GlbFacts {
    pub mime: &'static str,
    pub bytes: usize,
    pub triangles: u32,
    pub vertices: u32,
    pub draw_calls: u32,
    pub material_count: u32,
    pub texture_count: u32,
    pub skin_count: u32,
    pub joint_count: u32,
    pub keyframe_count: u32,
    pub geometry_buffer_bytes: u64,
    pub texture_bytes: u64,
    pub decoded_texture_bytes: u64,
    pub sub_nodes: Vec<String>,
    pub animations: Vec<String>,
    pub bounds_min: [f32; 3],
    pub bounds_max: [f32; 3],
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OptimizedModel3d {
    #[serde(skip)]
    pub bytes: Vec<u8>,
    pub mime: String,
    pub original_triangles: u32,
    pub triangles: u32,
    pub original_vertices: u32,
    pub vertices: u32,
    pub draw_calls: u32,
    pub materials: u32,
    pub textures: u32,
    pub sub_nodes: Vec<String>,
    pub animations: Vec<String>,
    pub bounds_min: [f32; 3],
    pub bounds_max: [f32; 3],
    pub geometry_bytes: usize,
    pub texture_bytes: usize,
    pub decoded_texture_bytes: u64,
    pub operations: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelDependency {
    pub path: String,
    pub bytes: usize,
    pub sha256: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepModelOutput {
    #[serde(skip)]
    pub bytes: Vec<u8>,
    pub file: String,
    pub mime: String,
    pub bytes_len: usize,
    pub sha256: String,
    pub triangles: u32,
    pub vertices: u32,
    pub draw_calls: u32,
    pub materials: u32,
    pub textures: u32,
    pub sub_nodes: Vec<String>,
    pub animations: Vec<String>,
    pub bounds_min: [f32; 3],
    pub bounds_max: [f32; 3],
    pub geometry_bytes: usize,
    pub texture_bytes: usize,
    pub decoded_texture_bytes: u64,
    pub operations: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepModelMaster {
    #[serde(skip)]
    pub bytes: Vec<u8>,
    pub file: String,
    pub bytes_len: usize,
    pub sha256: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrepModelReport {
    pub source_sha256: String,
    pub source_mime: String,
    pub dependencies: Vec<ModelDependency>,
    pub master: Option<PrepModelMaster>,
    pub outputs: Vec<PrepModelOutput>,
}

#[derive(Clone, Debug)]
pub(super) struct Vertex {
    pub pos: [f32; 3],
    pub normal: Option<[f32; 3]>,
    pub uv: Option<[f32; 2]>,
    pub color: Option<[f32; 4]>,
    pub joints: Option<[u16; 4]>,
    pub weights: Option<[f32; 4]>,
}

#[derive(Clone, Debug)]
pub(super) struct PrimitiveData {
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub material: Option<usize>,
    pub has_normals: bool,
    pub has_uvs: bool,
    pub has_colors: bool,
    pub has_skin: bool,
}

#[derive(Clone, Debug)]
pub(super) struct MeshData {
    pub name: Option<String>,
    pub primitives: Vec<PrimitiveData>,
}

#[derive(Clone, Debug)]
pub(super) struct NodeData {
    pub name: Option<String>,
    pub translation: [f32; 3],
    pub rotation: [f32; 4],
    pub scale: [f32; 3],
    pub matrix: Option<[f32; 16]>,
    pub mesh: Option<usize>,
    pub skin: Option<usize>,
    pub children: Vec<usize>,
}

impl Default for NodeData {
    fn default() -> Self {
        Self {
            name: None,
            translation: [0.0, 0.0, 0.0],
            rotation: [0.0, 0.0, 0.0, 1.0],
            scale: [1.0, 1.0, 1.0],
            matrix: None,
            mesh: None,
            skin: None,
            children: Vec::new(),
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct SkinData {
    pub name: Option<String>,
    pub joints: Vec<usize>,
    pub skeleton: Option<usize>,
    pub inverse_bind_matrices: Vec<[f32; 16]>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum AnimPath {
    Translation,
    Rotation,
    Scale,
}

impl AnimPath {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Translation => "translation",
            Self::Rotation => "rotation",
            Self::Scale => "scale",
        }
    }
    pub fn components(self) -> usize {
        match self {
            Self::Rotation => 4,
            Self::Translation | Self::Scale => 3,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum AnimInterpolation {
    Linear,
    Step,
}

impl AnimInterpolation {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Linear => "LINEAR",
            Self::Step => "STEP",
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct AnimTrack {
    pub node: usize,
    pub path: AnimPath,
    pub interpolation: AnimInterpolation,
    pub times: Vec<f32>,
    pub values: Vec<f32>,
}

#[derive(Clone, Debug)]
pub(super) struct AnimationClipData {
    pub name: String,
    pub tracks: Vec<AnimTrack>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(super) struct SamplerData {
    pub mag_filter: u32,
    pub min_filter: u32,
    pub wrap_s: u32,
    pub wrap_t: u32,
}

impl Default for SamplerData {
    fn default() -> Self {
        Self {
            mag_filter: 9729,
            min_filter: 9987,
            wrap_s: 10497,
            wrap_t: 10497,
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct TextureRef {
    pub image: usize,
    pub sampler: SamplerData,
    pub offset: [f32; 2],
    pub scale: [f32; 2],
    pub rotation: f32,
}

impl TextureRef {
    pub fn identity(image: usize) -> Self {
        Self {
            image,
            sampler: SamplerData::default(),
            offset: [0.0, 0.0],
            scale: [1.0, 1.0],
            rotation: 0.0,
        }
    }
    pub fn has_transform(&self) -> bool {
        self.offset != [0.0, 0.0] || self.scale != [1.0, 1.0] || self.rotation != 0.0
    }
}

#[derive(Clone, Debug)]
pub(super) struct MaterialData {
    pub name: Option<String>,
    pub base_color_factor: [f32; 4],
    pub base_color_texture: Option<TextureRef>,
    pub metallic_factor: f32,
    pub roughness_factor: f32,
    pub metallic_roughness_texture: Option<TextureRef>,
    pub normal_texture: Option<(TextureRef, f32)>,
    pub occlusion_texture: Option<(TextureRef, f32)>,
    pub emissive_factor: [f32; 3],
    pub emissive_texture: Option<TextureRef>,
    pub emissive_strength: f32,
    pub alpha_mode: String,
    pub alpha_cutoff: f32,
    pub double_sided: bool,
    pub unlit: bool,
}

impl Default for MaterialData {
    fn default() -> Self {
        Self {
            name: None,
            base_color_factor: [1.0, 1.0, 1.0, 1.0],
            base_color_texture: None,
            metallic_factor: 0.0,
            roughness_factor: 0.9,
            metallic_roughness_texture: None,
            normal_texture: None,
            occlusion_texture: None,
            emissive_factor: [0.0, 0.0, 0.0],
            emissive_texture: None,
            emissive_strength: 1.0,
            alpha_mode: "OPAQUE".into(),
            alpha_cutoff: 0.5,
            double_sided: false,
            unlit: false,
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct ImageData {
    pub bytes: Vec<u8>,
    pub mime: String,
}

#[derive(Clone, Debug)]
pub(super) struct SceneModel {
    pub nodes: Vec<NodeData>,
    pub roots: Vec<usize>,
    pub meshes: Vec<MeshData>,
    pub materials: Vec<MaterialData>,
    pub images: Vec<ImageData>,
    pub skins: Vec<SkinData>,
    pub animations: Vec<AnimationClipData>,
}

pub(super) fn mat4_identity() -> [f32; 16] {
    [
        1.0, 0.0, 0.0, 0.0, // col 0
        0.0, 1.0, 0.0, 0.0, // col 1
        0.0, 0.0, 1.0, 0.0, // col 2
        0.0, 0.0, 0.0, 1.0, // col 3
    ]
}

pub(super) fn mat4_mul(a: &[f32; 16], b: &[f32; 16]) -> [f32; 16] {
    let mut out = [0.0_f32; 16];
    for col in 0..4 {
        for row in 0..4 {
            out[col * 4 + row] = a[row] * b[col * 4]
                + a[4 + row] * b[col * 4 + 1]
                + a[8 + row] * b[col * 4 + 2]
                + a[12 + row] * b[col * 4 + 3];
        }
    }
    out
}

pub(super) fn mat4_from_trs(t: [f32; 3], q: [f32; 4], s: [f32; 3]) -> [f32; 16] {
    let [x, y, z, w] = q;
    let x2 = x + x;
    let y2 = y + y;
    let z2 = z + z;
    let xx = x * x2;
    let xy = x * y2;
    let xz = x * z2;
    let yy = y * y2;
    let yz = y * z2;
    let zz = z * z2;
    let wx = w * x2;
    let wy = w * y2;
    let wz = w * z2;
    [
        (1.0 - (yy + zz)) * s[0],
        (xy + wz) * s[0],
        (xz - wy) * s[0],
        0.0,
        (xy - wz) * s[1],
        (1.0 - (xx + zz)) * s[1],
        (yz + wx) * s[1],
        0.0,
        (xz + wy) * s[2],
        (yz - wx) * s[2],
        (1.0 - (xx + yy)) * s[2],
        0.0,
        t[0],
        t[1],
        t[2],
        1.0,
    ]
}

pub(super) fn mat4_transform_point(m: &[f32; 16], p: [f32; 3]) -> [f32; 3] {
    [
        m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
        m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
        m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ]
}

fn node_local_matrix(node: &Value) -> Result<[f32; 16]> {
    if let Some(arr) = node.get("matrix").and_then(Value::as_array) {
        let mut m = [0.0_f32; 16];
        for (i, v) in arr.iter().enumerate() {
            m[i] = v.as_f64().ok_or_else(|| glb::invalid("matrix"))? as f32;
        }
        return Ok(m);
    }
    let read_vec = |key: &str, default: &[f32]| -> Result<Vec<f32>> {
        match node.get(key) {
            None => Ok(default.to_vec()),
            Some(v) => v
                .as_array()
                .ok_or_else(|| glb::invalid(key))?
                .iter()
                .map(|n| n.as_f64().map(|x| x as f32).ok_or_else(|| glb::invalid(key)))
                .collect(),
        }
    };
    let t = read_vec("translation", &[0.0, 0.0, 0.0])?;
    let r = read_vec("rotation", &[0.0, 0.0, 0.0, 1.0])?;
    let s = read_vec("scale", &[1.0, 1.0, 1.0])?;
    Ok(mat4_from_trs(
        [t[0], t[1], t[2]],
        [r[0], r[1], r[2], r[3]],
        [s[0], s[1], s[2]],
    ))
}

fn check_tex_info(
    json: &Value,
    info: &Value,
    textures_len: usize,
    used_extensions: &BTreeSet<&str>,
) -> Result<()> {
    let idx = glb::number(&info["index"])?;
    if idx >= textures_len {
        return Err(glb::invalid("texture index out of range"));
    }
    let tex_coord = glb::offset(&info["texCoord"])?;
    if tex_coord != 0 {
        return Err(err("E_MODEL_UNSUPPORTED", "only TEXCOORD_0 supported"));
    }
    if let Some(ext) = info.get("extensions").and_then(|e| e.get("KHR_texture_transform")) {
        if !used_extensions.contains("KHR_texture_transform") {
            return Err(err("E_MODEL_UNSUPPORTED", "undeclared KHR_texture_transform"));
        }
        if let Some(tc) = ext.get("texCoord")
            && glb::number(tc)? != 0
        {
            return Err(err("E_MODEL_UNSUPPORTED", "only TEXCOORD_0 supported"));
        }
        for (key, len) in [("offset", 2), ("scale", 2)] {
            if let Some(v) = ext.get(key) {
                let arr = v.as_array().ok_or_else(|| glb::invalid(key))?;
                if arr.len() != len
                    || arr
                        .iter()
                        .any(|n| !n.as_f64().is_some_and(|x| (x as f32).is_finite()))
                {
                    return Err(glb::invalid("invalid KHR_texture_transform"));
                }
            }
        }
        if let Some(rot) = ext.get("rotation")
            && !rot.as_f64().is_some_and(|x| (x as f32).is_finite())
        {
            return Err(glb::invalid("invalid KHR_texture_transform rotation"));
        }
    }
    let _ = json;
    Ok(())
}

/// Strictly validate an embedded delivery GLB 2.0 binary against Tora's closed-format profile.
pub fn validate_embedded_glb(bytes: &[u8]) -> Result<GlbFacts> {
    validate_glb_with_limit(bytes, DELIVERY_BYTES)
}

/// Validate a canonical GLB 2.0 binary with a configurable byte cap (used by inspect-3d and delivery checks).
pub fn validate_glb_with_limit(bytes: &[u8], max_bytes: usize) -> Result<GlbFacts> {
    if bytes.is_empty() || bytes.len() > max_bytes {
        return Err(err("E_NATIVE_ASSET_SIZE", "GLB exceeds byte limit"));
    }
    let (json, bin) = glb::parse(bytes)?;
    glb::check_document(&json)?;

    let buffers = glb::entries(&json, "buffers")?;
    if buffers.len() != 1 {
        return Err(glb::invalid("expected exactly one GLB buffer"));
    }
    let buf_len = glb::number(&buffers[0]["byteLength"])?;
    if buf_len == 0 || buf_len > bin.len() || bin.len() - buf_len >= 4 {
        return Err(glb::invalid("buffer byteLength mismatch"));
    }

    let used_ext: BTreeSet<&str> = glb::entries(&json, "extensionsUsed")?
        .iter()
        .filter_map(Value::as_str)
        .collect();
    let quantized = used_ext.contains("KHR_mesh_quantization");

    // Validate images & textures
    let images = glb::entries(&json, "images")?;
    if images.len() > MODEL_MAX_TEXTURES {
        return Err(err("E_MODEL_TEXTURE", "too many embedded textures (>8)"));
    }
    let mut image_views = BTreeSet::new();
    let mut decoded_texture_bytes = 0_u64;
    let mut texture_bytes = 0_u64;
    for image in images {
        let bv_idx = glb::number(&image["bufferView"])?;
        let (img_bytes, stride) = glb::view(&json, bin, &image["bufferView"])?;
        if stride != 0 {
            return Err(err("E_MODEL_TEXTURE", "image bufferView must not set byteStride"));
        }
        let mime = image["mimeType"]
            .as_str()
            .ok_or_else(|| err("E_MODEL_TEXTURE", "missing image mimeType"))?;
        let (w, h) = match mime {
            "image/png" => validate_embedded_png(img_bytes)
                .map_err(|e| err("E_MODEL_TEXTURE", e.detail))?,
            "image/jpeg" => {
                supported_with_color_policy(img_bytes, true)
                    .map_err(|e| err("E_MODEL_TEXTURE", e.detail))?;
                embedded_jpeg_dimensions(img_bytes)
                    .map_err(|e| err("E_MODEL_TEXTURE", e.detail))?
            }
            _ => return Err(err("E_MODEL_TEXTURE", "only image/png and image/jpeg allowed")),
        };
        if w == 0 || h == 0 || w > MODEL_MAX_TEXTURE_SIDE || h > MODEL_MAX_TEXTURE_SIDE {
            return Err(err("E_MODEL_TEXTURE", "embedded texture exceeds 1024px side"));
        }
        if image_views.insert(bv_idx) {
            texture_bytes += img_bytes.len() as u64;
            decoded_texture_bytes = decoded_texture_bytes
                .saturating_add(u64::from(w) * u64::from(h) * 4);
        }
    }
    if decoded_texture_bytes > MODEL_MAX_DECODED_TEXTURE_BYTES {
        return Err(err(
            "E_MODEL_TEXTURE",
            "embedded decoded textures exceed 8 MiB",
        ));
    }

    let samplers = glb::entries(&json, "samplers")?;
    for sampler in samplers {
        for (key, allowed) in [
            ("magFilter", &[9728_u64, 9729][..]),
            ("minFilter", &[9728, 9729, 9984, 9985, 9986, 9987][..]),
            ("wrapS", &[33071, 33648, 10497][..]),
            ("wrapT", &[33071, 33648, 10497][..]),
        ] {
            if let Some(val) = sampler.get(key)
                && !val.as_u64().is_some_and(|n| allowed.contains(&n))
            {
                return Err(glb::invalid("invalid sampler parameter"));
            }
        }
    }

    let textures = glb::entries(&json, "textures")?;
    for tex in textures {
        glb::entry(images, &tex["source"])?;
        if let Some(s) = tex.get("sampler") {
            glb::entry(samplers, s)?;
        }
    }

    let materials = glb::entries(&json, "materials")?;
    if materials.len() > MODEL_MAX_MATERIALS {
        return Err(err("E_MODEL_BOUNDS", "too many materials (>16)"));
    }
    for mat in materials {
        if let Some(alpha) = mat.get("alphaMode").and_then(Value::as_str)
            && !matches!(alpha, "OPAQUE" | "MASK" | "BLEND")
        {
            return Err(glb::invalid("invalid alphaMode"));
        }
        if let Some(pbr) = mat.get("pbrMetallicRoughness") {
            if let Some(factor) = pbr.get("baseColorFactor").and_then(Value::as_array)
                && (factor.len() != 4
                    || factor
                        .iter()
                        .any(|v| !v.as_f64().is_some_and(|n| (n as f32).is_finite())))
            {
                return Err(glb::invalid("invalid baseColorFactor"));
            }
            for k in ["metallicFactor", "roughnessFactor"] {
                if let Some(v) = pbr.get(k)
                    && !v.as_f64().is_some_and(|n| (n as f32).is_finite())
                {
                    return Err(glb::invalid(k));
                }
            }
            if let Some(info) = pbr.get("baseColorTexture") {
                check_tex_info(&json, info, textures.len(), &used_ext)?;
            }
            if let Some(info) = pbr.get("metallicRoughnessTexture") {
                check_tex_info(&json, info, textures.len(), &used_ext)?;
            }
        }
        for key in ["normalTexture", "occlusionTexture", "emissiveTexture"] {
            if let Some(info) = mat.get(key) {
                check_tex_info(&json, info, textures.len(), &used_ext)?;
            }
        }
        if let Some(ef) = mat.get("emissiveFactor").and_then(Value::as_array)
            && (ef.len() != 3
                || ef
                    .iter()
                    .any(|v| !v.as_f64().is_some_and(|n| (n as f32).is_finite())))
        {
            return Err(glb::invalid("invalid emissiveFactor"));
        }
    }

    // Validate meshes, accessors, indices & collect per-mesh local bounds
    let meshes = glb::entries(&json, "meshes")?;
    if meshes.is_empty() {
        return Err(err("E_MODEL_BOUNDS", "GLB contains zero meshes"));
    }
    type MeshStats = (u32, u32, u32, [f32; 3], [f32; 3]);
    let mut mesh_stats: Vec<MeshStats> = Vec::with_capacity(meshes.len());
    for mesh in meshes {
        let prims = glb::entries(mesh, "primitives")?;
        if prims.is_empty() {
            return Err(err("E_MODEL_BOUNDS", "mesh contains zero primitives"));
        }
        let mut m_tris = 0_u32;
        let mut m_verts = 0_u32;
        let mut m_min = [f32::INFINITY; 3];
        let mut m_max = [f32::NEG_INFINITY; 3];
        for prim in prims {
            if prim.get("targets").is_some() {
                return Err(err("E_MODEL_UNSUPPORTED", "morph targets unsupported"));
            }
            let mode = prim.get("mode").and_then(Value::as_u64).unwrap_or(4);
            if mode != 4 {
                return Err(err("E_MODEL_UNSUPPORTED", "only triangle list mode (4) supported"));
            }
            if let Some(mat_idx) = prim.get("material") {
                glb::entry(materials, mat_idx)?;
            }
            let attrs = prim["attributes"]
                .as_object()
                .ok_or_else(|| glb::invalid("missing attributes"))?;
            let pos_id = attrs
                .get("POSITION")
                .ok_or_else(|| glb::invalid("missing POSITION attribute"))?;
            let pos_acc = glb::accessor(&json, bin, pos_id, true)?;
            if pos_acc.items != 3
                || !matches!(
                    (pos_acc.kind, quantized),
                    (5126, _) | (5122 | 5123, true)
                )
            {
                return Err(err("E_MODEL_UNSUPPORTED", "unsupported POSITION format"));
            }
            let vert_count = pos_acc.count;
            if vert_count == 0 || vert_count > MODEL_MAX_VERTICES_PER_PRIMITIVE {
                return Err(err("E_MODEL_BOUNDS", "vertex count out of range (1..=65535)"));
            }
            for i in 0..vert_count {
                for c in 0..3 {
                    let v = pos_acc.value(i, c);
                    if !v.is_finite() {
                        return Err(err("E_MODEL_BOUNDS", "non-finite POSITION"));
                    }
                    m_min[c] = m_min[c].min(v);
                    m_max[c] = m_max[c].max(v);
                }
            }
            for (sem, acc_id) in attrs {
                if sem == "POSITION" {
                    continue;
                }
                let acc = glb::accessor(&json, bin, acc_id, true)?;
                if acc.count != vert_count {
                    return Err(glb::invalid("attribute count mismatch"));
                }
                match sem.as_str() {
                    "NORMAL" => {
                        if acc.items != 3
                            || !matches!(
                                (acc.kind, acc.normalized, quantized),
                                (5126, false, _) | (5120 | 5122, true, true)
                            )
                        {
                            return Err(err("E_MODEL_UNSUPPORTED", "unsupported NORMAL format"));
                        }
                    }
                    "TEXCOORD_0" => {
                        if acc.items != 2
                            || !matches!(
                                (acc.kind, acc.normalized, quantized),
                                (5126, false, _) | (5121 | 5123, true, _)
                            )
                        {
                            return Err(err("E_MODEL_UNSUPPORTED", "unsupported TEXCOORD_0 format"));
                        }
                    }
                    "COLOR_0" => {
                        if !(acc.items == 3 || acc.items == 4)
                            || !matches!(
                                (acc.kind, acc.normalized),
                                (5126, false) | (5121 | 5123, true)
                            )
                        {
                            return Err(err("E_MODEL_UNSUPPORTED", "unsupported COLOR_0 format"));
                        }
                    }
                    "JOINTS_0" => {
                        if acc.items != 4
                            || acc.normalized
                            || !matches!(acc.kind, 5121 | 5123)
                        {
                            return Err(err("E_MODEL_UNSUPPORTED", "unsupported JOINTS_0 format"));
                        }
                    }
                    "WEIGHTS_0" => {
                        if acc.items != 4
                            || !matches!(
                                (acc.kind, acc.normalized),
                                (5126, false) | (5121 | 5123, true)
                            )
                        {
                            return Err(err("E_MODEL_UNSUPPORTED", "unsupported WEIGHTS_0 format"));
                        }
                        for i in 0..acc.count {
                            for c in 0..4 {
                                let w = acc.value(i, c);
                                if !w.is_finite() || w < 0.0 {
                                    return Err(err("E_MODEL_BOUNDS", "invalid skin weight"));
                                }
                            }
                        }
                    }
                    _ => return Err(err("E_MODEL_UNSUPPORTED", format!("attribute {sem}"))),
                }
                for i in 0..acc.count {
                    for c in 0..acc.items {
                        if !acc.value(i, c).is_finite() {
                            return Err(err("E_MODEL_BOUNDS", "non-finite vertex attribute"));
                        }
                    }
                }
            }
            let tri_count = if let Some(idx_id) = prim.get("indices") {
                let idx_acc = glb::accessor(&json, bin, idx_id, false)?;
                if idx_acc.items != 1
                    || idx_acc.normalized
                    || !matches!(idx_acc.kind, 5121 | 5123 | 5125)
                    || idx_acc.count < 3
                    || !idx_acc.count.is_multiple_of(3)
                {
                    return Err(err("E_MODEL_BOUNDS", "invalid indices accessor"));
                }
                for i in 0..idx_acc.count {
                    let v_idx = idx_acc.value(i, 0) as usize;
                    if v_idx >= vert_count {
                        return Err(err("E_MODEL_BOUNDS", "index out of bounds"));
                    }
                }
                (idx_acc.count / 3) as u32
            } else {
                if vert_count < 3 || !vert_count.is_multiple_of(3) {
                    return Err(err("E_MODEL_BOUNDS", "non-indexed vertex count not divisible by 3"));
                }
                (vert_count / 3) as u32
            };
            m_tris = m_tris.saturating_add(tri_count);
            m_verts = m_verts.saturating_add(vert_count as u32);
        }
        mesh_stats.push((m_tris, m_verts, prims.len() as u32, m_min, m_max));
    }

    // Traverse active scene to compute world bounds, active triangle counts, and selectable subNodes
    let scenes = glb::entries(&json, "scenes")?;
    let active_scene_idx = json
        .get("scene")
        .map(glb::number)
        .transpose()?
        .unwrap_or(0);
    let active_scene = scenes
        .get(active_scene_idx)
        .ok_or_else(|| err("E_MODEL_GRAPH", "invalid active scene"))?;
    let nodes = glb::entries(&json, "nodes")?;

    let mut total_tris = 0_u32;
    let mut total_verts = 0_u32;
    let mut draw_calls = 0_u32;
    let mut bounds_min = [f32::INFINITY; 3];
    let mut bounds_max = [f32::NEG_INFINITY; 3];
    let mut sub_nodes = Vec::new();
    let mut seen_names = BTreeSet::new();

    #[allow(clippy::too_many_arguments)]
    fn visit_scene_node(
        nodes: &[Value],
        mesh_stats: &[MeshStats],
        idx: usize,
        parent_mat: [f32; 16],
        total_tris: &mut u32,
        total_verts: &mut u32,
        draw_calls: &mut u32,
        bounds_min: &mut [f32; 3],
        bounds_max: &mut [f32; 3],
        sub_nodes: &mut Vec<String>,
        seen_names: &mut BTreeSet<String>,
    ) -> Result<()> {
        let node = nodes.get(idx).ok_or_else(|| glb::invalid("node index"))?;
        if let Some(name) = node.get("name").and_then(Value::as_str)
            && !name.is_empty()
            && seen_names.insert(name.to_owned())
        {
            sub_nodes.push(name.to_owned());
        }
        let world = mat4_mul(&parent_mat, &node_local_matrix(node)?);
        if let Some(mesh_idx) = node.get("mesh").map(glb::number).transpose()? {
            let (tris, verts, prims, lmin, lmax) = mesh_stats[mesh_idx];
            *total_tris = total_tris.saturating_add(tris);
            *total_verts = total_verts.saturating_add(verts);
            *draw_calls = draw_calls.saturating_add(prims);
            for cx in [lmin[0], lmax[0]] {
                for cy in [lmin[1], lmax[1]] {
                    for cz in [lmin[2], lmax[2]] {
                        let p = mat4_transform_point(&world, [cx, cy, cz]);
                        for c in 0..3 {
                            bounds_min[c] = bounds_min[c].min(p[c]);
                            bounds_max[c] = bounds_max[c].max(p[c]);
                        }
                    }
                }
            }
        }
        for child in glb::entries(node, "children")? {
            visit_scene_node(
                nodes,
                mesh_stats,
                glb::number(child)?,
                world,
                total_tris,
                total_verts,
                draw_calls,
                bounds_min,
                bounds_max,
                sub_nodes,
                seen_names,
            )?;
        }
        Ok(())
    }

    for root in glb::entries(active_scene, "nodes")? {
        visit_scene_node(
            nodes,
            &mesh_stats,
            glb::number(root)?,
            mat4_identity(),
            &mut total_tris,
            &mut total_verts,
            &mut draw_calls,
            &mut bounds_min,
            &mut bounds_max,
            &mut sub_nodes,
            &mut seen_names,
        )?;
    }

    if total_tris == 0 || total_tris > MODEL_MAX_TRIANGLES {
        return Err(err(
            "E_MODEL_BOUNDS",
            format!("model triangle count {total_tris} out of bounds (1..={MODEL_MAX_TRIANGLES})"),
        ));
    }
    if !bounds_min.iter().chain(bounds_max.iter()).all(|v| v.is_finite()) {
        bounds_min = [0.0; 3];
        bounds_max = [0.0; 3];
    }

    // Validate skins & inverseBindMatrices, and verify skinned mesh JOINTS_0 bounds
    let skins = glb::entries(&json, "skins")?;
    let mut joint_count = 0_u32;
    let mut skin_joint_lens = Vec::with_capacity(skins.len());
    for skin in skins {
        let joints = glb::entries(skin, "joints")?;
        if joints.is_empty() || joints.len() > MODEL_MAX_JOINTS_PER_SKIN {
            return Err(err("E_MODEL_GRAPH", "skin joint limit (1..=64)"));
        }
        joint_count = joint_count.saturating_add(joints.len() as u32);
        skin_joint_lens.push(joints.len());
        if let Some(ibm_id) = skin.get("inverseBindMatrices") {
            let ibm = glb::accessor(&json, bin, ibm_id, false)?;
            if ibm.items != 16 || ibm.kind != 5126 || ibm.normalized || ibm.count != joints.len() {
                return Err(err("E_MODEL_BOUNDS", "invalid inverseBindMatrices accessor"));
            }
            for i in 0..ibm.count {
                for c in 0..16 {
                    if !ibm.value(i, c).is_finite() {
                        return Err(err("E_MODEL_BOUNDS", "non-finite inverseBindMatrix"));
                    }
                }
            }
        }
    }
    for node in nodes {
        if let (Some(m_val), Some(s_val)) = (node.get("mesh"), node.get("skin")) {
            let m_idx = glb::number(m_val)?;
            let s_idx = glb::number(s_val)?;
            let max_j = skin_joint_lens[s_idx];
            for prim in glb::entries(&meshes[m_idx], "primitives")? {
                if let Some(attrs) = prim.get("attributes").and_then(Value::as_object)
                    && let Some(j_id) = attrs.get("JOINTS_0")
                {
                    let j_acc = glb::accessor(&json, bin, j_id, true)?;
                    for i in 0..j_acc.count {
                        for c in 0..4 {
                            if (j_acc.value(i, c) as usize) >= max_j {
                                return Err(err("E_MODEL_BOUNDS", "JOINTS_0 index out of skin range"));
                            }
                        }
                    }
                }
            }
        }
    }

    // Validate animations & keyframe bounds
    let anims = glb::entries(&json, "animations")?;
    let mut anim_names = Vec::with_capacity(anims.len());
    let mut total_keyframes = 0_usize;
    for (a_idx, anim) in anims.iter().enumerate() {
        let name = anim
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("clip_{a_idx}"));
        anim_names.push(name);
        let samplers = glb::entries(anim, "samplers")?;
        for ch in glb::entries(anim, "channels")? {
            let s_idx = glb::number(&ch["sampler"])?;
            let sampler = &samplers[s_idx];
            let path = ch["target"]["path"].as_str().unwrap_or("");
            let input = glb::accessor(&json, bin, &sampler["input"], false)?;
            let output = glb::accessor(&json, bin, &sampler["output"], false)?;
            let expected_items = if path == "rotation" { 4 } else { 3 };
            if input.items != 1
                || input.kind != 5126
                || input.normalized
                || output.items != expected_items
                || output.kind != 5126
                || output.normalized
                || output.count != input.count
            {
                return Err(err("E_MODEL_BOUNDS", "invalid animation sampler accessors"));
            }
            total_keyframes = total_keyframes.saturating_add(input.count);
            if total_keyframes > MODEL_MAX_KEYFRAMES {
                return Err(err("E_MODEL_BOUNDS", "animation keyframes exceed 8192 limit"));
            }
            let mut prev_t = f32::NEG_INFINITY;
            for i in 0..input.count {
                let t = input.value(i, 0);
                if !t.is_finite() || t < prev_t {
                    return Err(err("E_MODEL_BOUNDS", "non-monotonic or non-finite animation timestamp"));
                }
                prev_t = t;
                let mut q_sq = 0.0_f32;
                for c in 0..expected_items {
                    let val = output.value(i, c);
                    if !val.is_finite() {
                        return Err(err("E_MODEL_BOUNDS", "non-finite animation keyframe value"));
                    }
                    q_sq += val * val;
                }
                if path == "rotation" && (q_sq.sqrt() - 1.0).abs() > 0.02 {
                    return Err(err("E_MODEL_BOUNDS", "non-unit animation rotation quaternion"));
                }
            }
        }
    }

    let mut geometry_buffer_bytes = 0_u64;
    for (idx, bv) in glb::entries(&json, "bufferViews")?.iter().enumerate() {
        let len = glb::number(&bv["byteLength"])? as u64;
        if !image_views.contains(&idx) {
            geometry_buffer_bytes = geometry_buffer_bytes.saturating_add(len);
        }
    }

    Ok(GlbFacts {
        mime: "model/gltf-binary",
        bytes: bytes.len(),
        triangles: total_tris,
        vertices: total_verts,
        draw_calls,
        material_count: materials.len() as u32,
        texture_count: images.len() as u32,
        skin_count: skins.len() as u32,
        joint_count,
        keyframe_count: total_keyframes as u32,
        geometry_buffer_bytes,
        texture_bytes,
        decoded_texture_bytes,
        sub_nodes,
        animations: anim_names,
        bounds_min,
        bounds_max,
    })
}

pub fn optimize_model_bytes(
    bytes: &[u8],
    mime: &str,
    options: &OptimizeModelOptions,
) -> Result<OptimizedModel3d> {
    if bytes.is_empty() || bytes.len() as u64 > MODEL_MAX_SOURCE_BYTES {
        return Err(err("E_NATIVE_ASSET_SIZE", "3D source exceeds 32 MiB"));
    }
    if options.mode == OptimizeMode::None {
        if mime != "model/gltf-binary" {
            return Err(err(
                "E_NATIVE_ASSET_MIME",
                "optimize mode 'none' requires a valid canonical model/gltf-binary",
            ));
        }
        let facts = validate_embedded_glb(bytes)?;
        return Ok(OptimizedModel3d {
            bytes: bytes.to_vec(),
            mime: "model/gltf-binary".into(),
            original_triangles: facts.triangles,
            triangles: facts.triangles,
            original_vertices: facts.vertices,
            vertices: facts.vertices,
            draw_calls: facts.draw_calls,
            materials: facts.material_count,
            textures: facts.texture_count,
            sub_nodes: facts.sub_nodes,
            animations: facts.animations,
            bounds_min: facts.bounds_min,
            bounds_max: facts.bounds_max,
            geometry_bytes: facts.geometry_buffer_bytes as usize,
            texture_bytes: facts.texture_bytes as usize,
            decoded_texture_bytes: facts.decoded_texture_bytes,
            operations: vec!["validate-only;original-bytes".into()],
            warnings: Vec::new(),
        });
    }
    let mut deps = BTreeMap::new();
    let model = match mime {
        "model/gltf-binary" => optimize::import_glb(bytes, None, None, &mut deps)?,
        "model/gltf+json" => optimize::import_gltf_json(bytes, None, None, &mut deps)?,
        "model/obj" => obj::import_obj(bytes, None, None, &mut deps)?,
        _ => return Err(err("E_NATIVE_ASSET_MIME", format!("unsupported 3D mime: {mime}"))),
    };
    optimize::optimize_scene_model(model, options)
}

fn infer_model_mime(path: &str, bytes: &[u8]) -> Result<&'static str> {
    if bytes.len() >= 12 && &bytes[..4] == b"glTF" {
        return Ok("model/gltf-binary");
    }
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".glb") {
        Ok("model/gltf-binary")
    } else if lower.ends_with(".gltf") {
        Ok("model/gltf+json")
    } else if lower.ends_with(".obj") {
        Ok("model/obj")
    } else {
        Err(err("E_NATIVE_ASSET_MIME", "expected .glb, .gltf, or .obj"))
    }
}

fn valid_prefix(prefix: &str) -> Result<String> {
    if prefix.is_empty()
        || prefix.len() > 48
        || !prefix
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
    {
        return Err(err(
            "E_ASSET_REQUEST",
            "outputPrefix must be 1–48 ASCII letters, digits, '-' or '_'",
        ));
    }
    Ok(prefix.to_owned())
}

pub fn prep_model_bundle(
    root: &Path,
    entry_rel: &str,
    options: &PrepModelOptions,
) -> Result<PrepModelReport> {
    let entry_bytes = read_source_with_limit(root, entry_rel, MODEL_MAX_SOURCE_BYTES)?;
    let source_mime = infer_model_mime(entry_rel, &entry_bytes)?;
    let source_sha256 = format!("sha256:{}", hash(&entry_bytes));
    let prefix = valid_prefix(options.output_prefix.as_deref().unwrap_or("model"))?;

    let mut dep_map = BTreeMap::<String, (usize, String)>::new();
    dep_map.insert(
        entry_rel.to_owned(),
        (entry_bytes.len(), source_sha256.clone()),
    );
    let base_dir = Path::new(entry_rel)
        .parent()
        .and_then(|p| {
            let s = p.to_str().unwrap_or("");
            if s.is_empty() { None } else { Some(s) }
        });

    let mut model = match source_mime {
        "model/gltf-binary" => optimize::import_glb(&entry_bytes, Some(root), base_dir, &mut dep_map)?,
        "model/gltf+json" => optimize::import_gltf_json(&entry_bytes, Some(root), base_dir, &mut dep_map)?,
        "model/obj" => obj::import_obj(&entry_bytes, Some(root), base_dir, &mut dep_map)?,
        _ => return Err(err("E_NATIVE_ASSET_MIME", source_mime)),
    };

    let mut prep_ops = Vec::new();
    optimize::apply_mechanical_prep(&mut model, options, &mut prep_ops)?;

    // Build an uncompressed lossless canonical master GLB if requested (default true)
    let emit_master = options.emit_lossless_master.unwrap_or(true);
    let master = if emit_master {
        let master_opts = OptimizeModelOptions {
            mode: OptimizeMode::Lossless,
            preserve_geometry: true,
            preserve_resolution: options.preserve_resolution,
            preserve_named_nodes: options.preserve_named_nodes,
            preserve_nodes: options.preserve_nodes.clone(),
            max_texture_side: Some(MODEL_MAX_TEXTURE_SIDE),
            target_triangles: None,
            max_geometric_error: None,
            target_bytes: Some(MODEL_MAX_SOURCE_BYTES as usize),
        };
        let built = optimize::optimize_scene_model_with_cap(
            model.clone(),
            &master_opts,
            MODEL_MAX_SOURCE_BYTES as usize,
        )?;
        let master_sha = format!("sha256:{}", hash(&built.bytes));
        let master_len = built.bytes.len();
        Some(PrepModelMaster {
            bytes: built.bytes,
            file: format!("{prefix}.master.glb"),
            bytes_len: master_len,
            sha256: master_sha,
        })
    } else {
        None
    };

    let delivery_opts = OptimizeModelOptions {
        mode: options.mode,
        preserve_geometry: options.preserve_geometry,
        preserve_resolution: options.preserve_resolution,
        preserve_named_nodes: options.preserve_named_nodes,
        preserve_nodes: options.preserve_nodes.clone(),
        max_texture_side: options.max_texture_side,
        target_triangles: options.target_triangles,
        max_geometric_error: None,
        target_bytes: options.target_bytes,
    };
    let mut delivery = optimize::optimize_scene_model(model, &delivery_opts)?;
    let mut ops = prep_ops;
    ops.append(&mut delivery.operations);
    let out_sha = format!("sha256:{}", hash(&delivery.bytes));
    let out_len = delivery.bytes.len();

    let dependencies = dep_map
        .into_iter()
        .map(|(path, (bytes, sha256))| ModelDependency {
            path,
            bytes,
            sha256,
        })
        .collect();

    Ok(PrepModelReport {
        source_sha256,
        source_mime: source_mime.to_owned(),
        dependencies,
        master,
        outputs: vec![PrepModelOutput {
            bytes: delivery.bytes,
            file: format!("{prefix}.glb"),
            mime: "model/gltf-binary".into(),
            bytes_len: out_len,
            sha256: out_sha,
            triangles: delivery.triangles,
            vertices: delivery.vertices,
            draw_calls: delivery.draw_calls,
            materials: delivery.materials,
            textures: delivery.textures,
            sub_nodes: delivery.sub_nodes,
            animations: delivery.animations,
            bounds_min: delivery.bounds_min,
            bounds_max: delivery.bounds_max,
            geometry_bytes: delivery.geometry_bytes,
            texture_bytes: delivery.texture_bytes,
            decoded_texture_bytes: delivery.decoded_texture_bytes,
            operations: ops,
            warnings: delivery.warnings,
        }],
    })
}

pub(super) fn resolve_relative_path(base_dir: Option<&str>, raw_ref: &str) -> Result<String> {
    let cleaned = raw_ref.trim().replace('\\', "/");
    if cleaned.is_empty()
        || cleaned.starts_with('/')
        || cleaned.contains("://")
        || cleaned.contains(':')
        || cleaned.contains('\0')
    {
        return Err(err("E_ASSET_PATH", format!("unsafe model dependency path: {raw_ref}")));
    }
    let mut parts: Vec<&str> = Vec::new();
    if let Some(dir) = base_dir {
        for seg in dir.split('/') {
            if !seg.is_empty() && seg != "." {
                parts.push(seg);
            }
        }
    }
    for seg in cleaned.split('/') {
        match seg {
            "" | "." => continue,
            ".." => {
                if parts.pop().is_none() {
                    return Err(err("E_ASSET_PATH", format!("dependency escapes root: {raw_ref}")));
                }
            }
            other => parts.push(other),
        }
    }
    if parts.is_empty() {
        return Err(err("E_ASSET_PATH", format!("empty dependency path: {raw_ref}")));
    }
    Ok(parts.join("/"))
}

pub(super) fn ensure_finite_3(v: [f32; 3]) -> Result<[f32; 3]> {
    if v.iter().all(|x| x.is_finite()) {
        Ok(v)
    } else {
        Err(err("E_MODEL_BOUNDS", "non-finite 3D coordinate"))
    }
}

pub(super) fn normalize_or_up(n: [f32; 3]) -> [f32; 3] {
    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    if len.is_finite() && len > 1e-8 {
        [n[0] / len, n[1] / len, n[2] / len]
    } else {
        [0.0, 1.0, 0.0]
    }
}

pub(super) fn srgb_to_linear(c: f32) -> f32 {
    let c = c.clamp(0.0, 1.0);
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

#[cfg(test)]
mod tests;
