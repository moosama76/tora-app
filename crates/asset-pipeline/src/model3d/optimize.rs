//! Pure-Rust GLB/glTF importer, node-preserving topology optimizer, channel-aware texture
//! optimizer, and 4-byte-aligned KHR_mesh_quantization GLB writer.
use super::{
    AnimInterpolation, AnimPath, AnimTrack, AnimationClipData, ImageData, MODEL_MAX_ANIMATIONS,
    MODEL_MAX_JOINTS_PER_SKIN, MODEL_MAX_KEYFRAMES, MODEL_MAX_NODES, MODEL_MAX_SKINS,
    MODEL_MAX_SOURCE_BYTES, MODEL_MAX_TEXTURE_SIDE, MODEL_MAX_VERTICES_PER_PRIMITIVE,
    MODEL_SOFT_BYTES, MaterialData, MeshData, NodeData, OptimizeModelOptions, OptimizedModel3d,
    PrepModelOptions, PrimitiveData, SamplerData, SceneModel, SkinData, TextureRef, Vertex,
    ensure_finite_3, glb, mat4_from_trs, mat4_identity, mat4_mul, mat4_transform_point,
    normalize_or_up, resolve_relative_path, simplify, validate_glb_with_limit,
};
use crate::{
    DELIVERY_BYTES, OptimizeMode, OptimizeOptions, Result, best_png, err, hash,
    optimize_image_bytes, read_source_with_limit, resize_upload,
};
use data_encoding::BASE64;
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, RgbaImage};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::Cursor;
use std::path::Path;

#[derive(Clone, Copy, PartialEq, Eq)]
enum ChannelKind {
    Srgb,
    Normal,
    Orm,
    Mixed,
}

impl ChannelKind {
    fn merge(self, other: Self) -> Self {
        if self == other { self } else { Self::Mixed }
    }
}

fn decode_data_uri(uri: &str) -> Result<(Vec<u8>, String)> {
    let rest = uri.strip_prefix("data:").ok_or_else(|| {
        err(
            "E_MODEL_EXTERNAL_DEPS",
            "external URI requires prep_assets / prep-3d",
        )
    })?;
    let (meta, payload) = rest
        .split_once(',')
        .ok_or_else(|| err("E_MODEL_CORRUPT", "malformed data URI"))?;
    let is_b64 = meta.ends_with(";base64");
    let mime = meta
        .strip_suffix(";base64")
        .unwrap_or(meta)
        .trim()
        .to_owned();
    if !is_b64 {
        return Err(err("E_MODEL_CORRUPT", "non-base64 data URI unsupported"));
    }
    let clean: String = payload
        .chars()
        .filter(|c| !c.is_ascii_whitespace())
        .collect();
    let bytes = BASE64
        .decode(clean.as_bytes())
        .map_err(|_| err("E_MODEL_CORRUPT", "invalid base64 data URI"))?;
    Ok((bytes, mime))
}

fn read_buffer_slice<'a>(
    json: &Value,
    buffers: &'a [Vec<u8>],
    bv_index: &Value,
) -> Result<(&'a [u8], usize)> {
    let def = glb::entry(glb::entries(json, "bufferViews")?, bv_index)?;
    let buf_idx = glb::number(&def["buffer"])?;
    let buf = buffers
        .get(buf_idx)
        .ok_or_else(|| glb::invalid("buffer index out of range"))?;
    let start = glb::offset(&def["byteOffset"])?;
    let len = glb::number(&def["byteLength"])?;
    let stride = glb::offset(&def["byteStride"])?;
    let end = start
        .checked_add(len)
        .ok_or_else(|| glb::invalid("bufferView overflow"))?;
    let slice = buf
        .get(start..end)
        .ok_or_else(|| glb::invalid("bufferView out of range"))?;
    Ok((slice, stride))
}

fn read_accessor_values(
    json: &Value,
    buffers: &[Vec<u8>],
    index: &Value,
) -> Result<(Vec<f32>, usize, usize)> {
    let a = glb::entry(glb::entries(json, "accessors")?, index)?;
    if a.get("sparse").is_some() {
        return Err(err("E_MODEL_UNSUPPORTED", "sparse accessors unsupported"));
    }
    let kind = a["componentType"]
        .as_u64()
        .ok_or_else(|| glb::invalid("missing componentType"))?;
    let size = match kind {
        5120 | 5121 => 1,
        5122 | 5123 => 2,
        5125 | 5126 => 4,
        _ => return Err(glb::invalid("invalid componentType")),
    };
    let items = match a["type"].as_str() {
        Some("SCALAR") => 1,
        Some("VEC2") => 2,
        Some("VEC3") => 3,
        Some("VEC4") => 4,
        Some("MAT4") => 16,
        _ => return Err(glb::invalid("invalid accessor type")),
    };
    let (bv_bytes, bv_stride) = read_buffer_slice(json, buffers, &a["bufferView"])?;
    let stride = if bv_stride == 0 {
        size * items
    } else {
        bv_stride
    };
    let start = glb::offset(&a["byteOffset"])?;
    let count = glb::number(&a["count"])?;
    let normalized = a["normalized"].as_bool().unwrap_or(false);
    if count == 0 || count > 250_000 || stride < size * items {
        return Err(glb::invalid("invalid accessor bounds"));
    }
    let total_len = (count - 1)
        .checked_mul(stride)
        .and_then(|v| v.checked_add(size * items))
        .ok_or_else(|| glb::invalid("accessor overflow"))?;
    let slice = start
        .checked_add(total_len)
        .and_then(|end| bv_bytes.get(start..end))
        .ok_or_else(|| glb::invalid("accessor slice out of range"))?;
    let acc = glb::Accessor {
        bytes: slice,
        stride,
        count,
        kind,
        items,
        normalized,
    };
    let mut out = Vec::with_capacity(count * items);
    for i in 0..count {
        for c in 0..items {
            let v = acc.value(i, c);
            if !v.is_finite() {
                return Err(err("E_MODEL_BOUNDS", "non-finite accessor value"));
            }
            out.push(v);
        }
    }
    Ok((out, count, items))
}

fn import_gltf_document(
    json: &Value,
    bin_chunk: Option<&[u8]>,
    root: Option<&Path>,
    base_dir: Option<&str>,
    deps: &mut BTreeMap<String, (usize, String)>,
) -> Result<SceneModel> {
    if json["asset"]["version"] != "2.0" {
        return Err(glb::invalid("expected glTF 2.0"));
    }
    if !glb::entries(json, "cameras")?.is_empty() {
        return Err(err("E_MODEL_UNSUPPORTED", "cameras unsupported"));
    }
    for ext in glb::entries(json, "extensionsRequired")? {
        let name = ext.as_str().unwrap_or("");
        if !matches!(
            name,
            "KHR_mesh_quantization"
                | "KHR_materials_unlit"
                | "KHR_texture_transform"
                | "KHR_materials_emissive_strength"
        ) {
            return Err(err(
                "E_MODEL_UNSUPPORTED",
                format!("required extension {name}"),
            ));
        }
    }

    // Load buffers
    let mut buffers = Vec::new();
    for (idx, buf_def) in glb::entries(json, "buffers")?.iter().enumerate() {
        if let Some(uri) = buf_def.get("uri").and_then(Value::as_str) {
            if uri.starts_with("data:") {
                let (data, _) = decode_data_uri(uri)?;
                buffers.push(data);
            } else {
                let Some(dir_root) = root else {
                    return Err(err(
                        "E_MODEL_EXTERNAL_DEPS",
                        "glTF references external buffer URI; prepare via prep_assets / prep-3d",
                    ));
                };
                let rel = resolve_relative_path(base_dir, uri)?;
                let data = read_source_with_limit(dir_root, &rel, MODEL_MAX_SOURCE_BYTES)?;
                deps.insert(rel, (data.len(), format!("sha256:{}", hash(&data))));
                buffers.push(data);
            }
        } else if idx == 0 {
            let chunk = bin_chunk.ok_or_else(|| glb::invalid("missing GLB BIN chunk"))?;
            buffers.push(chunk.to_vec());
        } else {
            return Err(glb::invalid("missing buffer URI"));
        }
    }

    // Load images
    let mut images = Vec::new();
    for img_def in glb::entries(json, "images")? {
        let raw_bytes = if let Some(uri) = img_def.get("uri").and_then(Value::as_str) {
            if uri.starts_with("data:") {
                decode_data_uri(uri)?.0
            } else {
                let Some(dir_root) = root else {
                    return Err(err(
                        "E_MODEL_EXTERNAL_DEPS",
                        "glTF references external image URI; prepare via prep_assets / prep-3d",
                    ));
                };
                let rel = resolve_relative_path(base_dir, uri)?;
                let data = read_source_with_limit(dir_root, &rel, MODEL_MAX_SOURCE_BYTES)?;
                deps.insert(rel, (data.len(), format!("sha256:{}", hash(&data))));
                data
            }
        } else if let Some(bv) = img_def.get("bufferView") {
            let (slice, _) = read_buffer_slice(json, &buffers, bv)?;
            slice.to_vec()
        } else {
            return Err(err("E_MODEL_TEXTURE", "image missing uri and bufferView"));
        };
        let mime = match image::guess_format(&raw_bytes).map_err(|e| err("E_MODEL_TEXTURE", e))? {
            ImageFormat::Png => "image/png",
            ImageFormat::Jpeg => "image/jpeg",
            _ => {
                return Err(err(
                    "E_MODEL_TEXTURE",
                    "only static PNG and JPEG textures supported",
                ));
            }
        };
        images.push(ImageData {
            bytes: raw_bytes,
            mime: mime.to_owned(),
        });
    }

    // Load samplers & textures
    let samplers_json = glb::entries(json, "samplers")?;
    let textures_json = glb::entries(json, "textures")?;
    let read_tex_ref = |info: &Value| -> Result<TextureRef> {
        let tex_idx = glb::number(&info["index"])?;
        let tex = textures_json
            .get(tex_idx)
            .ok_or_else(|| glb::invalid("texture index out of range"))?;
        let img_idx = glb::number(&tex["source"])?;
        if img_idx >= images.len() {
            return Err(glb::invalid("image index out of range"));
        }
        let sampler = if let Some(s_idx) = tex.get("sampler").map(glb::number).transpose()? {
            let s = samplers_json
                .get(s_idx)
                .ok_or_else(|| glb::invalid("sampler index"))?;
            SamplerData {
                mag_filter: s.get("magFilter").and_then(Value::as_u64).unwrap_or(9729) as u32,
                min_filter: s.get("minFilter").and_then(Value::as_u64).unwrap_or(9987) as u32,
                wrap_s: s.get("wrapS").and_then(Value::as_u64).unwrap_or(10497) as u32,
                wrap_t: s.get("wrapT").and_then(Value::as_u64).unwrap_or(10497) as u32,
            }
        } else {
            SamplerData::default()
        };
        let mut offset = [0.0_f32, 0.0];
        let mut scale = [1.0_f32, 1.0];
        let mut rotation = 0.0_f32;
        if let Some(ext) = info
            .get("extensions")
            .and_then(|e| e.get("KHR_texture_transform"))
        {
            if let Some(arr) = ext.get("offset").and_then(Value::as_array)
                && arr.len() == 2
            {
                offset = [
                    arr[0].as_f64().unwrap_or(0.0) as f32,
                    arr[1].as_f64().unwrap_or(0.0) as f32,
                ];
            }
            if let Some(arr) = ext.get("scale").and_then(Value::as_array)
                && arr.len() == 2
            {
                scale = [
                    arr[0].as_f64().unwrap_or(1.0) as f32,
                    arr[1].as_f64().unwrap_or(1.0) as f32,
                ];
            }
            if let Some(r) = ext.get("rotation").and_then(Value::as_f64) {
                rotation = r as f32;
            }
        }
        Ok(TextureRef {
            image: img_idx,
            sampler,
            offset,
            scale,
            rotation,
        })
    };

    // Load materials
    let mut materials = Vec::new();
    for mat_def in glb::entries(json, "materials")? {
        let mut mat = MaterialData {
            name: mat_def
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            metallic_factor: 1.0,
            roughness_factor: 1.0,
            ..MaterialData::default()
        };
        if let Some(pbr) = mat_def.get("pbrMetallicRoughness") {
            if let Some(arr) = pbr.get("baseColorFactor").and_then(Value::as_array)
                && arr.len() == 4
            {
                mat.base_color_factor = [
                    arr[0].as_f64().unwrap_or(1.0) as f32,
                    arr[1].as_f64().unwrap_or(1.0) as f32,
                    arr[2].as_f64().unwrap_or(1.0) as f32,
                    arr[3].as_f64().unwrap_or(1.0) as f32,
                ];
            }
            if let Some(m) = pbr.get("metallicFactor").and_then(Value::as_f64) {
                mat.metallic_factor = m as f32;
            }
            if let Some(r) = pbr.get("roughnessFactor").and_then(Value::as_f64) {
                mat.roughness_factor = r as f32;
            }
            if let Some(info) = pbr.get("baseColorTexture") {
                mat.base_color_texture = Some(read_tex_ref(info)?);
            }
            if let Some(info) = pbr.get("metallicRoughnessTexture") {
                mat.metallic_roughness_texture = Some(read_tex_ref(info)?);
            }
        }
        if let Some(info) = mat_def.get("normalTexture") {
            let scale = info.get("scale").and_then(Value::as_f64).unwrap_or(1.0) as f32;
            mat.normal_texture = Some((read_tex_ref(info)?, scale));
        }
        if let Some(info) = mat_def.get("occlusionTexture") {
            let strength = info.get("strength").and_then(Value::as_f64).unwrap_or(1.0) as f32;
            mat.occlusion_texture = Some((read_tex_ref(info)?, strength));
        }
        if let Some(arr) = mat_def.get("emissiveFactor").and_then(Value::as_array)
            && arr.len() == 3
        {
            mat.emissive_factor = [
                arr[0].as_f64().unwrap_or(0.0) as f32,
                arr[1].as_f64().unwrap_or(0.0) as f32,
                arr[2].as_f64().unwrap_or(0.0) as f32,
            ];
        }
        if let Some(info) = mat_def.get("emissiveTexture") {
            mat.emissive_texture = Some(read_tex_ref(info)?);
        }
        if let Some(alpha) = mat_def.get("alphaMode").and_then(Value::as_str) {
            mat.alpha_mode = alpha.to_owned();
        }
        if let Some(cutoff) = mat_def.get("alphaCutoff").and_then(Value::as_f64) {
            mat.alpha_cutoff = cutoff as f32;
        }
        mat.double_sided = mat_def
            .get("doubleSided")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if let Some(ext) = mat_def.get("extensions") {
            if ext.get("KHR_materials_unlit").is_some() {
                mat.unlit = true;
            }
            if let Some(es) = ext
                .get("KHR_materials_emissive_strength")
                .and_then(|e| e.get("emissiveStrength"))
                .and_then(Value::as_f64)
            {
                mat.emissive_strength = es as f32;
            }
        }
        materials.push(mat);
    }

    // Load meshes
    let mut meshes = Vec::new();
    for mesh_def in glb::entries(json, "meshes")? {
        let mut primitives = Vec::new();
        for prim in glb::entries(mesh_def, "primitives")? {
            if prim.get("targets").is_some() {
                return Err(err("E_MODEL_UNSUPPORTED", "morph targets unsupported"));
            }
            let mode = prim.get("mode").and_then(Value::as_u64).unwrap_or(4);
            if mode != 4 {
                return Err(err(
                    "E_MODEL_UNSUPPORTED",
                    "only triangle list mode (4) supported",
                ));
            }
            let attrs = prim["attributes"]
                .as_object()
                .ok_or_else(|| glb::invalid("missing attributes"))?;
            let (pos_vals, vert_count, pos_items) = read_accessor_values(
                json,
                &buffers,
                attrs
                    .get("POSITION")
                    .ok_or_else(|| glb::invalid("missing POSITION"))?,
            )?;
            if pos_items != 3 {
                return Err(glb::invalid("POSITION must be VEC3"));
            }
            let norm_vals = attrs
                .get("NORMAL")
                .map(|id| read_accessor_values(json, &buffers, id))
                .transpose()?;
            let uv_vals = attrs
                .get("TEXCOORD_0")
                .map(|id| read_accessor_values(json, &buffers, id))
                .transpose()?;
            let col_vals = attrs
                .get("COLOR_0")
                .map(|id| read_accessor_values(json, &buffers, id))
                .transpose()?;
            let joints_vals = attrs
                .get("JOINTS_0")
                .map(|id| read_accessor_values(json, &buffers, id))
                .transpose()?;
            let weights_vals = attrs
                .get("WEIGHTS_0")
                .map(|id| read_accessor_values(json, &buffers, id))
                .transpose()?;
            let has_skin = joints_vals.is_some() && weights_vals.is_some();

            let mut vertices = Vec::with_capacity(vert_count);
            for i in 0..vert_count {
                let pos =
                    ensure_finite_3([pos_vals[i * 3], pos_vals[i * 3 + 1], pos_vals[i * 3 + 2]])?;
                let normal = norm_vals.as_ref().map(|(vals, _, _)| {
                    normalize_or_up([vals[i * 3], vals[i * 3 + 1], vals[i * 3 + 2]])
                });
                let uv = uv_vals
                    .as_ref()
                    .map(|(vals, _, _)| [vals[i * 2], vals[i * 2 + 1]]);
                let color = col_vals.as_ref().map(|(vals, _, items)| {
                    if *items == 4 {
                        [
                            vals[i * 4],
                            vals[i * 4 + 1],
                            vals[i * 4 + 2],
                            vals[i * 4 + 3],
                        ]
                    } else {
                        [vals[i * 3], vals[i * 3 + 1], vals[i * 3 + 2], 1.0]
                    }
                });
                let (joints, weights) = if has_skin {
                    let jv = &joints_vals.as_ref().unwrap().0;
                    let wv = &weights_vals.as_ref().unwrap().0;
                    let j = [
                        jv[i * 4].max(0.0).round() as u16,
                        jv[i * 4 + 1].max(0.0).round() as u16,
                        jv[i * 4 + 2].max(0.0).round() as u16,
                        jv[i * 4 + 3].max(0.0).round() as u16,
                    ];
                    let mut w = [
                        wv[i * 4].max(0.0),
                        wv[i * 4 + 1].max(0.0),
                        wv[i * 4 + 2].max(0.0),
                        wv[i * 4 + 3].max(0.0),
                    ];
                    let sum = w[0] + w[1] + w[2] + w[3];
                    if sum > 1e-8 {
                        for val in &mut w {
                            *val /= sum;
                        }
                    } else {
                        w = [1.0, 0.0, 0.0, 0.0];
                    }
                    (Some(j), Some(w))
                } else {
                    (None, None)
                };
                vertices.push(Vertex {
                    pos,
                    normal,
                    uv,
                    color,
                    joints,
                    weights,
                });
            }
            let indices = if let Some(idx_id) = prim.get("indices") {
                let (vals, count, _) = read_accessor_values(json, &buffers, idx_id)?;
                if count < 3 || !count.is_multiple_of(3) {
                    return Err(err("E_MODEL_BOUNDS", "invalid index count"));
                }
                let mut idx_out = Vec::with_capacity(count);
                for v in vals {
                    let u = v as u32;
                    if (u as usize) >= vert_count {
                        return Err(err("E_MODEL_BOUNDS", "index out of range"));
                    }
                    idx_out.push(u);
                }
                idx_out
            } else {
                if vert_count < 3 || !vert_count.is_multiple_of(3) {
                    return Err(err("E_MODEL_BOUNDS", "non-indexed primitive vertex count"));
                }
                (0..vert_count as u32).collect()
            };
            let mat = prim.get("material").map(glb::number).transpose()?;
            if let Some(m) = mat
                && m >= materials.len()
            {
                return Err(glb::invalid("material index out of range"));
            }
            primitives.push(PrimitiveData {
                vertices,
                indices,
                material: mat,
                has_normals: norm_vals.is_some(),
                has_uvs: uv_vals.is_some(),
                has_colors: col_vals.is_some(),
                has_skin,
            });
        }
        meshes.push(MeshData {
            name: mesh_def
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            primitives,
        });
    }

    // Load nodes
    let mut nodes = Vec::new();
    for node_def in glb::entries(json, "nodes")? {
        let mut nd = NodeData {
            name: node_def
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            mesh: node_def.get("mesh").map(glb::number).transpose()?,
            skin: node_def.get("skin").map(glb::number).transpose()?,
            children: glb::entries(node_def, "children")?
                .iter()
                .map(glb::number)
                .collect::<Result<Vec<_>>>()?,
            ..NodeData::default()
        };
        if let Some(arr) = node_def.get("matrix").and_then(Value::as_array)
            && arr.len() == 16
        {
            let mut m = [0.0_f32; 16];
            for (i, v) in arr.iter().enumerate() {
                m[i] = v.as_f64().ok_or_else(|| glb::invalid("matrix"))? as f32;
            }
            nd.matrix = Some(m);
        } else {
            if let Some(arr) = node_def.get("translation").and_then(Value::as_array)
                && arr.len() == 3
            {
                nd.translation = [
                    arr[0].as_f64().unwrap_or(0.0) as f32,
                    arr[1].as_f64().unwrap_or(0.0) as f32,
                    arr[2].as_f64().unwrap_or(0.0) as f32,
                ];
            }
            if let Some(arr) = node_def.get("rotation").and_then(Value::as_array)
                && arr.len() == 4
            {
                nd.rotation = [
                    arr[0].as_f64().unwrap_or(0.0) as f32,
                    arr[1].as_f64().unwrap_or(0.0) as f32,
                    arr[2].as_f64().unwrap_or(0.0) as f32,
                    arr[3].as_f64().unwrap_or(1.0) as f32,
                ];
            }
            if let Some(arr) = node_def.get("scale").and_then(Value::as_array)
                && arr.len() == 3
            {
                nd.scale = [
                    arr[0].as_f64().unwrap_or(1.0) as f32,
                    arr[1].as_f64().unwrap_or(1.0) as f32,
                    arr[2].as_f64().unwrap_or(1.0) as f32,
                ];
            }
        }
        nodes.push(nd);
    }

    let scenes = glb::entries(json, "scenes")?;
    if scenes.is_empty() {
        return Err(err("E_MODEL_GRAPH", "glTF missing scenes"));
    }
    let scene_idx = json.get("scene").map(glb::number).transpose()?.unwrap_or(0);
    let roots = glb::entries(
        scenes
            .get(scene_idx)
            .ok_or_else(|| err("E_MODEL_GRAPH", "invalid scene index"))?,
        "nodes",
    )?
    .iter()
    .map(glb::number)
    .collect::<Result<Vec<_>>>()?;

    // Load skins
    let skins_json = glb::entries(json, "skins")?;
    if skins_json.len() > MODEL_MAX_SKINS {
        return Err(err("E_MODEL_GRAPH", "skin limit (>4)"));
    }
    let mut skins = Vec::with_capacity(skins_json.len());
    for skin_def in skins_json {
        let joints: Vec<usize> = glb::entries(skin_def, "joints")?
            .iter()
            .map(glb::number)
            .collect::<Result<Vec<_>>>()?;
        if joints.is_empty() || joints.len() > MODEL_MAX_JOINTS_PER_SKIN {
            return Err(err("E_MODEL_GRAPH", "skin joint limit (1..=64)"));
        }
        for &j in &joints {
            if j >= nodes.len() {
                return Err(glb::invalid("skin joint index out of range"));
            }
        }
        let skeleton = skin_def.get("skeleton").map(glb::number).transpose()?;
        let inverse_bind_matrices = if let Some(ibm_id) = skin_def.get("inverseBindMatrices") {
            let (vals, count, items) = read_accessor_values(json, &buffers, ibm_id)?;
            if items != 16 || count != joints.len() {
                return Err(err("E_MODEL_BOUNDS", "inverseBindMatrices count mismatch"));
            }
            let mut mats = Vec::with_capacity(count);
            for i in 0..count {
                let mut m = [0.0_f32; 16];
                m.copy_from_slice(&vals[i * 16..(i + 1) * 16]);
                mats.push(m);
            }
            mats
        } else {
            vec![mat4_identity(); joints.len()]
        };
        skins.push(SkinData {
            name: skin_def
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned),
            joints,
            skeleton,
            inverse_bind_matrices,
        });
    }

    // Load animations (resampling CUBICSPLINE -> LINEAR so delivery strictly uses LINEAR/STEP)
    let anims_json = glb::entries(json, "animations")?;
    if anims_json.len() > MODEL_MAX_ANIMATIONS {
        return Err(err("E_MODEL_GRAPH", "animation clip limit (>16)"));
    }
    let mut animations = Vec::with_capacity(anims_json.len());
    for (a_idx, anim_def) in anims_json.iter().enumerate() {
        let name = anim_def
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("clip_{a_idx}"));
        let samplers = glb::entries(anim_def, "samplers")?;
        let mut tracks = Vec::new();
        for ch in glb::entries(anim_def, "channels")? {
            let s_idx = glb::number(&ch["sampler"])?;
            let sampler = samplers
                .get(s_idx)
                .ok_or_else(|| glb::invalid("sampler index"))?;
            let target = ch
                .get("target")
                .and_then(Value::as_object)
                .ok_or_else(|| glb::invalid("missing channel target"))?;
            let Some(node_val) = target.get("node") else {
                continue;
            };
            let node = glb::number(node_val)?;
            if node >= nodes.len() {
                return Err(glb::invalid("animation target node out of range"));
            }
            let path = match target.get("path").and_then(Value::as_str) {
                Some("translation") => AnimPath::Translation,
                Some("rotation") => AnimPath::Rotation,
                Some("scale") => AnimPath::Scale,
                other => {
                    return Err(err(
                        "E_MODEL_UNSUPPORTED",
                        format!("animation target path {:?}", other),
                    ));
                }
            };
            let interp_str = sampler
                .get("interpolation")
                .and_then(Value::as_str)
                .unwrap_or("LINEAR");
            let (raw_times, t_count, t_items) =
                read_accessor_values(json, &buffers, &sampler["input"])?;
            let (raw_vals, v_count, v_items) =
                read_accessor_values(json, &buffers, &sampler["output"])?;
            let stride = path.components();
            if t_items != 1 || v_items != stride {
                return Err(err("E_MODEL_BOUNDS", "animation accessor type mismatch"));
            }
            let (interpolation, times, mut values) = match interp_str {
                "STEP" => {
                    if v_count != t_count {
                        return Err(err("E_MODEL_BOUNDS", "STEP keyframe count mismatch"));
                    }
                    (AnimInterpolation::Step, raw_times, raw_vals)
                }
                "LINEAR" => {
                    if v_count != t_count {
                        return Err(err("E_MODEL_BOUNDS", "LINEAR keyframe count mismatch"));
                    }
                    (AnimInterpolation::Linear, raw_times, raw_vals)
                }
                "CUBICSPLINE" => {
                    if v_count != t_count * 3 {
                        return Err(err("E_MODEL_BOUNDS", "CUBICSPLINE keyframe count mismatch"));
                    }
                    let mut out_t = Vec::new();
                    let mut out_v = Vec::new();
                    let sub_steps = 4usize;
                    for i in 0..t_count {
                        let base_v = (i * 3 + 1) * stride;
                        out_t.push(raw_times[i]);
                        out_v.extend_from_slice(&raw_vals[base_v..base_v + stride]);
                        if i + 1 < t_count {
                            let dt = raw_times[i + 1] - raw_times[i];
                            let v0 = &raw_vals[base_v..base_v + stride];
                            let b0 = &raw_vals[(i * 3 + 2) * stride..(i * 3 + 3) * stride];
                            let a1 = &raw_vals[((i + 1) * 3) * stride..((i + 1) * 3 + 1) * stride];
                            let v1 =
                                &raw_vals[((i + 1) * 3 + 1) * stride..((i + 1) * 3 + 2) * stride];
                            for s in 1..sub_steps {
                                let u = s as f32 / sub_steps as f32;
                                let u2 = u * u;
                                let u3 = u2 * u;
                                let h00 = 2.0 * u3 - 3.0 * u2 + 1.0;
                                let h10 = u3 - 2.0 * u2 + u;
                                let h01 = -2.0 * u3 + 3.0 * u2;
                                let h11 = u3 - u2;
                                out_t.push(raw_times[i] + dt * u);
                                for c in 0..stride {
                                    out_v.push(
                                        h00 * v0[c]
                                            + h10 * dt * b0[c]
                                            + h01 * v1[c]
                                            + h11 * dt * a1[c],
                                    );
                                }
                            }
                        }
                    }
                    (AnimInterpolation::Linear, out_t, out_v)
                }
                other => {
                    return Err(err(
                        "E_MODEL_UNSUPPORTED",
                        format!("animation interpolation {other}"),
                    ));
                }
            };
            if path == AnimPath::Rotation {
                normalize_quat_track(&mut values);
            }
            tracks.push(AnimTrack {
                node,
                path,
                interpolation,
                times,
                values,
            });
        }
        animations.push(AnimationClipData { name, tracks });
    }

    Ok(SceneModel {
        nodes,
        roots,
        meshes,
        materials,
        images,
        skins,
        animations,
    })
}

pub(super) fn import_glb(
    bytes: &[u8],
    root: Option<&Path>,
    base_dir: Option<&str>,
    deps: &mut BTreeMap<String, (usize, String)>,
) -> Result<SceneModel> {
    let (json, bin) = glb::parse(bytes)?;
    import_gltf_document(&json, Some(bin), root, base_dir, deps)
}

pub(super) fn import_gltf_json(
    bytes: &[u8],
    root: Option<&Path>,
    base_dir: Option<&str>,
    deps: &mut BTreeMap<String, (usize, String)>,
) -> Result<SceneModel> {
    let json: Value = serde_json::from_slice(bytes).map_err(|e| err("E_MODEL_CORRUPT", e))?;
    import_gltf_document(&json, None, root, base_dir, deps)
}

fn node_matrix(nd: &NodeData) -> [f32; 16] {
    nd.matrix
        .unwrap_or_else(|| mat4_from_trs(nd.translation, nd.rotation, nd.scale))
}

fn compute_model_bounds(model: &SceneModel) -> ([f32; 3], [f32; 3]) {
    let mut bmin = [f32::INFINITY; 3];
    let mut bmax = [f32::NEG_INFINITY; 3];
    fn walk(
        model: &SceneModel,
        idx: usize,
        parent: [f32; 16],
        bmin: &mut [f32; 3],
        bmax: &mut [f32; 3],
    ) {
        let Some(nd) = model.nodes.get(idx) else {
            return;
        };
        let world = mat4_mul(&parent, &node_matrix(nd));
        if let Some(m_idx) = nd.mesh
            && let Some(mesh) = model.meshes.get(m_idx)
        {
            for prim in &mesh.primitives {
                for v in &prim.vertices {
                    let p = mat4_transform_point(&world, v.pos);
                    for c in 0..3 {
                        bmin[c] = bmin[c].min(p[c]);
                        bmax[c] = bmax[c].max(p[c]);
                    }
                }
            }
        }
        for &child in &nd.children {
            walk(model, child, world, bmin, bmax);
        }
    }
    for &r in &model.roots {
        walk(model, r, mat4_identity(), &mut bmin, &mut bmax);
    }
    if !bmin[0].is_finite() {
        ([0.0; 3], [0.0; 3])
    } else {
        (bmin, bmax)
    }
}

pub(super) fn apply_mechanical_prep(
    model: &mut SceneModel,
    options: &PrepModelOptions,
    ops: &mut Vec<String>,
) -> Result<()> {
    let z_up = matches!(options.up_axis.as_deref(), Some("z" | "Z"));
    let target_h = options.target_height_meters;
    let pivot = options.pivot_mode.as_deref().unwrap_or("origin");
    if !matches!(pivot, "origin" | "center" | "bottom-center") {
        return Err(err(
            "E_ASSET_REQUEST",
            "pivotMode must be origin, center, or bottom-center",
        ));
    }
    if let Some(h) = target_h
        && (!h.is_finite() || h <= 0.0 || h > 1000.0)
    {
        return Err(err("E_ASSET_REQUEST", "targetHeightMeters out of range"));
    }
    if !z_up && target_h.is_none() && pivot == "origin" {
        return Ok(());
    }

    // Wrap roots in an unnamed normalization root or apply cleanly while keeping named nodes untouched!
    if z_up {
        // Rotate -90 deg around X: (x, y, z) -> (x, z, -y)
        let rot_idx = model.nodes.len();
        let angle = -std::f32::consts::FRAC_PI_4;
        let old_roots = std::mem::take(&mut model.roots);
        model.nodes.push(NodeData {
            name: None,
            rotation: [angle.sin(), 0.0, 0.0, angle.cos()],
            children: old_roots,
            ..NodeData::default()
        });
        model.roots.push(rot_idx);
        ops.push("up-axis:z-to-y".into());
    }

    if target_h.is_some() || pivot != "origin" {
        let (bmin, bmax) = compute_model_bounds(model);
        let size = [bmax[0] - bmin[0], bmax[1] - bmin[1], bmax[2] - bmin[2]];
        let scale = match target_h {
            Some(h) if size[1] > 1e-6 => h / size[1],
            _ => 1.0,
        };
        let center = [
            (bmin[0] + bmax[0]) * 0.5,
            (bmin[1] + bmax[1]) * 0.5,
            (bmin[2] + bmax[2]) * 0.5,
        ];
        let offset = match pivot {
            "center" => [-center[0] * scale, -center[1] * scale, -center[2] * scale],
            "bottom-center" => [-center[0] * scale, -bmin[1] * scale, -center[2] * scale],
            _ => [0.0, 0.0, 0.0],
        };
        if (scale - 1.0).abs() > 1e-6 || offset != [0.0, 0.0, 0.0] {
            let wrap_idx = model.nodes.len();
            let old_roots = std::mem::take(&mut model.roots);
            model.nodes.push(NodeData {
                name: None,
                translation: offset,
                scale: [scale, scale, scale],
                children: old_roots,
                ..NodeData::default()
            });
            model.roots.push(wrap_idx);
            if let Some(h) = target_h {
                ops.push(format!("normalize-height:{h}m"));
            }
            if pivot != "origin" {
                ops.push(format!("pivot:{pivot}"));
            }
        }
    }
    Ok(())
}

fn count_stats(model: &SceneModel) -> (u32, u32) {
    let mut tris = 0_u32;
    let mut verts = 0_u32;
    for mesh in &model.meshes {
        for prim in &mesh.primitives {
            tris = tris.saturating_add((prim.indices.len() / 3) as u32);
            verts = verts.saturating_add(prim.vertices.len() as u32);
        }
    }
    (tris, verts)
}

fn weld_and_clean_primitive(
    prim: &mut PrimitiveData,
    material: Option<&MaterialData>,
    exact_mode: bool,
) {
    let unlit = material.is_some_and(|m| m.unlit);
    let uses_texture = material.is_some_and(|m| {
        m.base_color_texture.is_some()
            || m.metallic_roughness_texture.is_some()
            || m.normal_texture.is_some()
            || m.occlusion_texture.is_some()
            || m.emissive_texture.is_some()
    });
    if unlit {
        prim.has_normals = false;
    }
    if !uses_texture {
        prim.has_uvs = false;
    }
    if prim.has_colors
        && prim.vertices.iter().all(|v| {
            v.color
                .is_none_or(|c| c.iter().all(|&x| (x - 1.0).abs() < 1e-4))
        })
    {
        prim.has_colors = false;
    }

    // Filter degenerate triangles
    let mut clean_indices = Vec::with_capacity(prim.indices.len());
    for &[a, b, c] in prim.indices.as_chunks::<3>().0 {
        if a == b || b == c || a == c {
            continue;
        }
        let pa = prim.vertices[a as usize].pos;
        let pb = prim.vertices[b as usize].pos;
        let pc = prim.vertices[c as usize].pos;
        let e1 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
        let e2 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
        let cx = e1[1] * e2[2] - e1[2] * e2[1];
        let cy = e1[2] * e2[0] - e1[0] * e2[2];
        let cz = e1[0] * e2[1] - e1[1] * e2[0];
        if cx * cx + cy * cy + cz * cz <= 1e-20 {
            continue;
        }
        clean_indices.extend_from_slice(&[a, b, c]);
    }
    if clean_indices.is_empty() && !prim.indices.is_empty() {
        // Keep original triangles if model is tiny-scale so we never zero out valid geometry.
        clean_indices = prim.indices.clone();
    }

    // Weld vertices deterministically (sequential fetch order)
    let quant_key = |v: &Vertex| -> Vec<i32> {
        let mut key = Vec::with_capacity(12);
        let q = |x: f32, scale: f32| -> i32 {
            if exact_mode {
                let x = if x == 0.0 { 0.0 } else { x };
                x.to_bits() as i32
            } else {
                (x * scale).round() as i32
            }
        };
        for c in 0..3 {
            key.push(q(v.pos[c], 10_000.0));
        }
        if prim.has_normals {
            let n = v.normal.unwrap_or([0.0, 1.0, 0.0]);
            for &val in &n {
                key.push(q(val, 1_000.0));
            }
        }
        if prim.has_uvs {
            let uv = v.uv.unwrap_or([0.0, 0.0]);
            for &val in &uv {
                key.push(q(val, 10_000.0));
            }
        }
        if prim.has_colors {
            let col = v.color.unwrap_or([1.0; 4]);
            for &val in &col {
                key.push(q(val, 255.0));
            }
        }
        if prim.has_skin {
            let j = v.joints.unwrap_or([0; 4]);
            let w = v.weights.unwrap_or([1.0, 0.0, 0.0, 0.0]);
            for &val in &j {
                key.push(val as i32);
            }
            for &val in &w {
                key.push(q(val, 255.0));
            }
        }
        key
    };

    let mut new_verts: Vec<Vertex> = Vec::new();
    let mut new_indices: Vec<u32> = Vec::with_capacity(clean_indices.len());
    let mut map: HashMap<Vec<i32>, u32> = HashMap::new();
    for old_idx in clean_indices {
        let mut v = prim.vertices[old_idx as usize].clone();
        if !prim.has_normals {
            v.normal = None;
        }
        if !prim.has_uvs {
            v.uv = None;
        }
        if !prim.has_colors {
            v.color = None;
        }
        let k = quant_key(&v);
        let idx = *map.entry(k).or_insert_with(|| {
            let id = new_verts.len() as u32;
            new_verts.push(v);
            id
        });
        new_indices.push(idx);
    }

    prim.vertices = new_verts;
    prim.indices = new_indices;
}

fn merge_same_material_primitives(mesh: &mut MeshData) {
    if mesh.primitives.len() <= 1 {
        return;
    }
    let mut merged: Vec<PrimitiveData> = Vec::new();
    for prim in std::mem::take(&mut mesh.primitives) {
        if let Some(target) = merged.iter_mut().find(|m| {
            m.material == prim.material
                && m.has_normals == prim.has_normals
                && m.has_uvs == prim.has_uvs
                && m.has_colors == prim.has_colors
                && m.has_skin == prim.has_skin
                && m.vertices.len() + prim.vertices.len() <= MODEL_MAX_VERTICES_PER_PRIMITIVE
        }) {
            let base = target.vertices.len() as u32;
            target.vertices.extend(prim.vertices);
            target
                .indices
                .extend(prim.indices.into_iter().map(|i| i + base));
        } else {
            merged.push(prim);
        }
    }
    mesh.primitives = merged;
}

fn decode_image_rgba(bytes: &[u8]) -> Result<(RgbaImage, ImageFormat, bool)> {
    let format = image::guess_format(bytes).map_err(|e| err("E_MODEL_TEXTURE", e))?;
    let mut reader = ImageReader::with_format(Cursor::new(bytes), format);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(96 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader
        .into_decoder()
        .map_err(|e| err("E_MODEL_TEXTURE", e))?;
    let has_icc = decoder.icc_profile().ok().flatten().is_some();
    let orientation = decoder
        .orientation()
        .map_err(|e| err("E_MODEL_TEXTURE", e))?;
    let mut img = DynamicImage::from_decoder(decoder).map_err(|e| err("E_MODEL_TEXTURE", e))?;
    img.apply_orientation(orientation);
    Ok((img.into_rgba8(), format, has_icc))
}

fn renormalize_normal_map(pixels: &mut RgbaImage) {
    for p in pixels.pixels_mut() {
        let nx = (p[0] as f32 / 127.5) - 1.0;
        let ny = (p[1] as f32 / 127.5) - 1.0;
        let nz = ((p[2] as f32 / 127.5) - 1.0).max(0.05);
        let len = (nx * nx + ny * ny + nz * nz).sqrt().max(1e-6);
        p[0] = (((nx / len) + 1.0) * 127.5).round().clamp(0.0, 255.0) as u8;
        p[1] = (((ny / len) + 1.0) * 127.5).round().clamp(0.0, 255.0) as u8;
        p[2] = (((nz / len) + 1.0) * 127.5).round().clamp(0.0, 255.0) as u8;
        p[3] = 255;
    }
}

fn uniform_pixel(pixels: &RgbaImage) -> Option<[u8; 4]> {
    let first = pixels.pixels().next()?.0;
    if pixels.pixels().all(|p| p.0 == first) {
        Some(first)
    } else {
        None
    }
}

fn is_flat_normal_map(pixels: &RgbaImage) -> bool {
    pixels
        .pixels()
        .all(|p| (p[0] as i32 - 128).abs() <= 1 && (p[1] as i32 - 128).abs() <= 1 && p[2] >= 253)
}

fn encode_jpeg_quality(pixels: &RgbaImage, quality: u8) -> Result<Vec<u8>> {
    let rgb = DynamicImage::ImageRgba8(pixels.clone()).into_rgb8();
    let mut out = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)
        .encode(
            rgb.as_raw(),
            rgb.width(),
            rgb.height(),
            image::ExtendedColorType::Rgb8,
        )
        .map_err(|e| err("E_ASSET_ENCODE", e))?;
    Ok(out)
}

fn fitted_dimensions((w, h): (u32, u32), max_side: u32) -> (u32, u32) {
    let longest = w.max(h);
    if longest <= max_side {
        return (w, h);
    }
    let scale = max_side as f64 / longest as f64;
    let fit = |v: u32| ((v as f64 * scale).round() as u32).max(1);
    (fit(w), fit(h))
}

fn optimize_textures(
    model: &mut SceneModel,
    mode: OptimizeMode,
    max_side: u32,
    preserve_resolution: bool,
    jpeg_quality: u8,
    ops: &mut Vec<String>,
) -> Result<()> {
    if model.images.is_empty() {
        return Ok(());
    }
    let decoded: Vec<(RgbaImage, ImageFormat, bool)> = model
        .images
        .iter()
        .map(|img| decode_image_rgba(&img.bytes))
        .collect::<Result<Vec<_>>>()?;

    // 1. Constant-map collapse on ORM, occlusion, and flat normal maps
    for mat in &mut model.materials {
        if let Some(ref tr) = mat.metallic_roughness_texture
            && let Some(u) = uniform_pixel(&decoded[tr.image].0)
        {
            mat.roughness_factor *= u[1] as f32 / 255.0;
            mat.metallic_factor *= u[2] as f32 / 255.0;
            mat.metallic_roughness_texture = None;
            ops.push("collapse-constant-orm".into());
        }
        if let Some((ref tr, _)) = mat.occlusion_texture
            && decoded[tr.image].0.pixels().all(|p| p[0] >= 254)
        {
            mat.occlusion_texture = None;
            ops.push("drop-white-occlusion".into());
        }
        if let Some((ref tr, _)) = mat.normal_texture
            && is_flat_normal_map(&decoded[tr.image].0)
        {
            mat.normal_texture = None;
            ops.push("drop-flat-normal".into());
        }
    }

    // 2. Classify channel usage of remaining referenced images
    let mut usage: BTreeMap<usize, ChannelKind> = BTreeMap::new();
    let mut mark = |idx: usize, kind: ChannelKind| {
        usage
            .entry(idx)
            .and_modify(|k| *k = k.merge(kind))
            .or_insert(kind);
    };
    for mat in &model.materials {
        if let Some(ref tr) = mat.base_color_texture {
            mark(tr.image, ChannelKind::Srgb);
        }
        if let Some(ref tr) = mat.emissive_texture {
            mark(tr.image, ChannelKind::Srgb);
        }
        if let Some((ref tr, _)) = mat.normal_texture {
            mark(tr.image, ChannelKind::Normal);
        }
        if let Some(ref tr) = mat.metallic_roughness_texture {
            mark(tr.image, ChannelKind::Orm);
        }
        if let Some((ref tr, _)) = mat.occlusion_texture {
            mark(tr.image, ChannelKind::Orm);
        }
    }

    // The master and the delivery both have an aggregate RGBA budget. Find the
    // largest side that fits before encoding. Three 1k PBR maps exceed 8 MiB
    // even though each passes the individual dimension check.
    let mut max_side = max_side;
    if !preserve_resolution && mode != OptimizeMode::None && usage.len() > 2 {
        let mut unique = BTreeSet::new();
        let dimensions: Vec<_> = usage
            .iter()
            .filter_map(|(&idx, &kind)| {
                let image = &decoded[idx].0;
                unique
                    .insert((kind as u8, image.dimensions(), image.as_raw()))
                    .then_some(image.dimensions())
            })
            .collect();
        let fits = |side| {
            dimensions
                .iter()
                .map(|&dims| {
                    let (w, h) = fitted_dimensions(dims, side);
                    u64::from(w) * u64::from(h) * 4
                })
                .sum::<u64>()
                <= super::MODEL_MAX_DECODED_TEXTURE_BYTES
        };
        if !fits(max_side) {
            let mut lo = 1;
            while lo < max_side {
                let mid = (lo + max_side).div_ceil(2);
                if fits(mid) {
                    lo = mid;
                } else {
                    max_side = mid - 1;
                }
            }
            ops.push(format!("texture-budget:max-side={max_side}"));
        }
    }

    // 3. Optimize + deduplicate by normalized RGBA hash + channel kind
    let mut new_images: Vec<ImageData> = Vec::new();
    let mut old_to_new: HashMap<usize, usize> = HashMap::new();
    let mut dedup: HashMap<(String, u8), usize> = HashMap::new();

    for (&old_idx, &kind) in &usage {
        let (orig_pixels, orig_format, has_icc) = &decoded[old_idx];
        let mut pixels = orig_pixels.clone();
        let longest = pixels.width().max(pixels.height());
        if longest > max_side {
            if preserve_resolution && longest > MODEL_MAX_TEXTURE_SIDE {
                return Err(err(
                    "E_MODEL_TEXTURE",
                    "preserveResolution conflicts with 1024px embedded 3D texture cap",
                ));
            }
            if !preserve_resolution {
                let (w, h) = fitted_dimensions(pixels.dimensions(), max_side);
                let old = (pixels.width(), pixels.height());
                pixels = resize_upload(&pixels, w, h);
                if kind == ChannelKind::Normal {
                    renormalize_normal_map(&mut pixels);
                    ops.push(format!(
                        "normal-resize:{}x{}->{}x{};renormalized",
                        old.0, old.1, w, h
                    ));
                } else {
                    ops.push(format!("tex-resize:{}x{}->{}x{}", old.0, old.1, w, h));
                }
            }
        }

        let key = (
            hash(pixels.as_raw()),
            match kind {
                ChannelKind::Srgb => 0,
                ChannelKind::Normal => 1,
                ChannelKind::Orm => 2,
                ChannelKind::Mixed => 3,
            },
        );
        if let Some(&existing) = dedup.get(&key) {
            old_to_new.insert(old_idx, existing);
            ops.push("dedup-embedded-texture".into());
            continue;
        }

        let (encoded_bytes, encoded_mime) = match (mode, kind) {
            (OptimizeMode::Lossless, _)
            | (_, ChannelKind::Normal | ChannelKind::Orm | ChannelKind::Mixed) => {
                let (png_bytes, enc) = best_png(&pixels)?;
                if mode == OptimizeMode::Lossless
                    && kind == ChannelKind::Srgb
                    && *orig_format == ImageFormat::Jpeg
                    && !has_icc
                    && pixels.dimensions() == orig_pixels.dimensions()
                    && model.images[old_idx].bytes.len() < png_bytes.len()
                {
                    ops.push("tex:retain-baseline-jpeg".into());
                    (model.images[old_idx].bytes.clone(), "image/jpeg".to_owned())
                } else {
                    ops.push(format!("tex:exact-png:{enc}"));
                    (png_bytes, "image/png".to_owned())
                }
            }
            (OptimizeMode::Auto, ChannelKind::Srgb) => {
                let (png_bytes, enc) = best_png(&pixels)?;
                let opaque = pixels.pixels().all(|p| p[3] == 255);
                if opaque && png_bytes.len() > 24_000 {
                    let jpg = encode_jpeg_quality(&pixels, jpeg_quality)?;
                    if jpg.len() * 4 <= png_bytes.len() * 3 {
                        ops.push(format!("tex:jpeg-q{jpeg_quality}"));
                        (jpg, "image/jpeg".to_owned())
                    } else {
                        ops.push(format!("tex:exact-png:{enc}"));
                        (png_bytes, "image/png".to_owned())
                    }
                } else {
                    // Use existing image optimizer when alpha PNG is still huge
                    if png_bytes.len() > 200_000 {
                        let opt = optimize_image_bytes(
                            &png_bytes,
                            &OptimizeOptions {
                                mode: OptimizeMode::Auto,
                                preserve_resolution: true,
                                allow_webp: false,
                            },
                        )?;
                        ops.push("tex:auto-image-pipeline".into());
                        (opt.bytes, opt.mime)
                    } else {
                        ops.push(format!("tex:exact-png:{enc}"));
                        (png_bytes, "image/png".to_owned())
                    }
                }
            }
            (OptimizeMode::None, _) => (
                model.images[old_idx].bytes.clone(),
                model.images[old_idx].mime.clone(),
            ),
        };

        let new_idx = new_images.len();
        new_images.push(ImageData {
            bytes: encoded_bytes,
            mime: encoded_mime,
        });
        dedup.insert(key, new_idx);
        old_to_new.insert(old_idx, new_idx);
    }

    // Remap image indices in materials
    let remap = |tr: &mut TextureRef| {
        if let Some(&new_idx) = old_to_new.get(&tr.image) {
            tr.image = new_idx;
        }
    };
    for mat in &mut model.materials {
        if let Some(ref mut tr) = mat.base_color_texture {
            remap(tr);
        }
        if let Some(ref mut tr) = mat.emissive_texture {
            remap(tr);
        }
        if let Some((ref mut tr, _)) = mat.normal_texture {
            remap(tr);
        }
        if let Some(ref mut tr) = mat.metallic_roughness_texture {
            remap(tr);
        }
        if let Some((ref mut tr, _)) = mat.occlusion_texture {
            remap(tr);
        }
    }
    model.images = new_images;
    Ok(())
}

fn normalize_quat_track(values: &mut [f32]) {
    let mut prev: Option<[f32; 4]> = None;
    for chunk in values.as_chunks_mut::<4>().0 {
        let len =
            (chunk[0] * chunk[0] + chunk[1] * chunk[1] + chunk[2] * chunk[2] + chunk[3] * chunk[3])
                .sqrt();
        if len.is_finite() && len > 1e-8 {
            for v in chunk.iter_mut() {
                *v /= len;
            }
        } else {
            chunk[0] = 0.0;
            chunk[1] = 0.0;
            chunk[2] = 0.0;
            chunk[3] = 1.0;
        }
        if let Some(p) = prev {
            let dot = p[0] * chunk[0] + p[1] * chunk[1] + p[2] * chunk[2] + p[3] * chunk[3];
            if dot < 0.0 {
                for v in chunk.iter_mut() {
                    *v = -*v;
                }
            }
        }
        prev = Some([chunk[0], chunk[1], chunk[2], chunk[3]]);
    }
}

fn slerp_quat(a: [f32; 4], b: [f32; 4], t: f32) -> [f32; 4] {
    let mut bx = b[0];
    let mut by = b[1];
    let mut bz = b[2];
    let mut bw = b[3];
    let mut dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw;
    if dot < 0.0 {
        dot = -dot;
        bx = -bx;
        by = -by;
        bz = -bz;
        bw = -bw;
    }
    let (s0, s1) = if dot > 0.9995 {
        (1.0 - t, t)
    } else {
        let theta = dot.clamp(-1.0, 1.0).acos();
        let sin_t = theta.sin().max(1e-6);
        (((1.0 - t) * theta).sin() / sin_t, (t * theta).sin() / sin_t)
    };
    let mut out = [
        s0 * a[0] + s1 * bx,
        s0 * a[1] + s1 * by,
        s0 * a[2] + s1 * bz,
        s0 * a[3] + s1 * bw,
    ];
    let len = (out[0] * out[0] + out[1] * out[1] + out[2] * out[2] + out[3] * out[3]).sqrt();
    if len > 1e-8 {
        for v in &mut out {
            *v /= len;
        }
    }
    out
}

fn prune_animations(model: &mut SceneModel, ops: &mut Vec<String>) -> Result<()> {
    if model.animations.is_empty() {
        return Ok(());
    }
    let mut before = 0_usize;
    let mut after = 0_usize;
    for clip in &mut model.animations {
        for track in &mut clip.tracks {
            let n = track.times.len();
            before += n;
            let stride = track.path.components();
            if n <= 1 {
                after += n;
                continue;
            }
            let eps = if track.path == AnimPath::Rotation {
                5e-4_f32
            } else {
                1e-4_f32
            };
            // Collapse constant tracks (all keyframes match first keyframe within epsilon)
            let first = &track.values[0..stride];
            let all_same = (1..n).all(|i| {
                let cur = &track.values[i * stride..(i + 1) * stride];
                if track.path == AnimPath::Rotation {
                    let dot = (first[0] * cur[0]
                        + first[1] * cur[1]
                        + first[2] * cur[2]
                        + first[3] * cur[3])
                        .abs();
                    (1.0 - dot.min(1.0)) <= eps * eps * 0.5
                } else {
                    (0..stride).all(|c| (cur[c] - first[c]).abs() <= eps)
                }
            });
            if all_same {
                track.times.truncate(1);
                track.values.truncate(stride);
                after += 1;
                continue;
            }
            if track.interpolation == AnimInterpolation::Linear && n >= 3 {
                // Greedy collinear keyframe pruning preserving exact start/end endpoints
                let mut keep = vec![0usize];
                let mut i = 0usize;
                while i + 1 < n {
                    let mut far = i + 1;
                    while far + 1 < n {
                        let cand = far + 1;
                        let t0 = track.times[i];
                        let t1 = track.times[cand];
                        let span = (t1 - t0).max(1e-8);
                        let mut ok = true;
                        for m in (i + 1)..cand {
                            let u = ((track.times[m] - t0) / span).clamp(0.0, 1.0);
                            let actual = &track.values[m * stride..(m + 1) * stride];
                            if track.path == AnimPath::Rotation {
                                let qa = [
                                    track.values[i * 4],
                                    track.values[i * 4 + 1],
                                    track.values[i * 4 + 2],
                                    track.values[i * 4 + 3],
                                ];
                                let qb = [
                                    track.values[cand * 4],
                                    track.values[cand * 4 + 1],
                                    track.values[cand * 4 + 2],
                                    track.values[cand * 4 + 3],
                                ];
                                let pred = slerp_quat(qa, qb, u);
                                let dot = (pred[0] * actual[0]
                                    + pred[1] * actual[1]
                                    + pred[2] * actual[2]
                                    + pred[3] * actual[3])
                                    .abs()
                                    .min(1.0);
                                let angle = 2.0 * dot.acos();
                                if angle > eps {
                                    ok = false;
                                    break;
                                }
                            } else {
                                for (c, &act_v) in actual.iter().enumerate().take(stride) {
                                    let a = track.values[i * stride + c];
                                    let b = track.values[cand * stride + c];
                                    let pred = a + (b - a) * u;
                                    if (pred - act_v).abs() > eps {
                                        ok = false;
                                        break;
                                    }
                                }
                                if !ok {
                                    break;
                                }
                            }
                        }
                        if ok {
                            far = cand;
                        } else {
                            break;
                        }
                    }
                    keep.push(far);
                    i = far;
                }
                if keep.len() < n {
                    let new_t: Vec<f32> = keep.iter().map(|&idx| track.times[idx]).collect();
                    let mut new_v = Vec::with_capacity(keep.len() * stride);
                    for &idx in &keep {
                        new_v.extend_from_slice(&track.values[idx * stride..(idx + 1) * stride]);
                    }
                    track.times = new_t;
                    track.values = new_v;
                }
            }
            if track.path == AnimPath::Rotation {
                normalize_quat_track(&mut track.values);
            }
            after += track.times.len();
        }
    }
    if after > MODEL_MAX_KEYFRAMES {
        return Err(err(
            "E_MODEL_BOUNDS",
            format!("animation keyframes {after} exceed {MODEL_MAX_KEYFRAMES} limit"),
        ));
    }
    if after < before {
        ops.push(format!("anim:prune-keyframes:{before}->{after}"));
    }
    Ok(())
}

fn collapse_unnamed_wrappers(
    model: &mut SceneModel,
    preserve_names: &BTreeSet<String>,
    preserve_named: bool,
) {
    // Protect nodes referenced by skins or animations as well as all named selectable nodes.
    let mut protected_indices: BTreeSet<usize> = BTreeSet::new();
    for skin in &model.skins {
        for &j in &skin.joints {
            protected_indices.insert(j);
        }
        if let Some(s) = skin.skeleton {
            protected_indices.insert(s);
        }
    }
    for clip in &model.animations {
        for tr in &clip.tracks {
            protected_indices.insert(tr.node);
        }
    }
    let mut changed = true;
    while changed {
        changed = false;
        for r_slot in 0..model.roots.len() {
            let idx = model.roots[r_slot];
            let nd = &model.nodes[idx];
            let locked = protected_indices.contains(&idx)
                || nd
                    .name
                    .as_ref()
                    .is_some_and(|n| preserve_named || preserve_names.contains(n));
            if !locked && nd.mesh.is_none() && nd.skin.is_none() && nd.children.len() == 1 {
                let child_idx = nd.children[0];
                let child_locked = protected_indices.contains(&child_idx)
                    || model.nodes[child_idx]
                        .name
                        .as_ref()
                        .is_some_and(|n| preserve_named || preserve_names.contains(n));
                if !child_locked {
                    let combined =
                        mat4_mul(&node_matrix(nd), &node_matrix(&model.nodes[child_idx]));
                    model.nodes[child_idx].matrix = Some(combined);
                    model.roots[r_slot] = child_idx;
                    changed = true;
                }
            }
        }
    }
}

fn push_aligned_view(
    bin: &mut Vec<u8>,
    views: &mut Vec<Value>,
    data: &[u8],
    stride: Option<usize>,
    target: Option<u32>,
) -> usize {
    let pad = (4 - (bin.len() % 4)) % 4;
    bin.resize(bin.len() + pad, 0);
    let offset = bin.len();
    bin.extend_from_slice(data);
    let mut obj = json!({
        "buffer": 0,
        "byteOffset": offset,
        "byteLength": data.len(),
    });
    if let Some(s) = stride {
        obj["byteStride"] = json!(s);
    }
    if let Some(t) = target {
        obj["target"] = json!(t);
    }
    let idx = views.len();
    views.push(obj);
    idx
}

fn emit_glb(model: &SceneModel, quantize: bool) -> Result<Vec<u8>> {
    let mut bin: Vec<u8> = Vec::new();
    let mut views: Vec<Value> = Vec::new();
    let mut accessors: Vec<Value> = Vec::new();
    let mut ext_used: BTreeSet<&'static str> = BTreeSet::new();
    let mut ext_required: BTreeSet<&'static str> = BTreeSet::new();

    // Pre-check whether we have room to attach quantization child nodes within 128-node cap.
    // Skinned meshes keep f32 POSITION so glTF 2.0 §3.7.3.1 (which ignores mesh-node transforms
    // during skinning) never shifts bind space relative to inverseBindMatrices.
    let skinned_meshes: BTreeSet<usize> = model
        .nodes
        .iter()
        .filter_map(|n| n.skin.and(n.mesh))
        .collect();
    let quantizable_mesh_nodes = model
        .nodes
        .iter()
        .filter(|n| n.mesh.is_some_and(|m| !skinned_meshes.contains(&m)))
        .count();
    let can_quantize_pos =
        quantize && (model.nodes.len() + quantizable_mesh_nodes <= MODEL_MAX_NODES);

    // Track per-mesh quantization AABB transform (center, half) if quantized
    let mut mesh_quant_xform: Vec<Option<([f32; 3], [f32; 3])>> =
        Vec::with_capacity(model.meshes.len());
    let mut meshes_json: Vec<Value> = Vec::with_capacity(model.meshes.len());

    for (mesh_idx, mesh) in model.meshes.iter().enumerate() {
        let is_skinned_mesh = skinned_meshes.contains(&mesh_idx);
        // Compute shared AABB across all primitives of this mesh so one child quantization node covers the whole mesh
        let mut m_min = [f32::INFINITY; 3];
        let mut m_max = [f32::NEG_INFINITY; 3];
        for prim in &mesh.primitives {
            for v in &prim.vertices {
                for c in 0..3 {
                    m_min[c] = m_min[c].min(v.pos[c]);
                    m_max[c] = m_max[c].max(v.pos[c]);
                }
            }
        }
        let use_q_pos = can_quantize_pos && !is_skinned_mesh && m_min[0].is_finite();
        let (center, half) = if use_q_pos {
            let c = [
                (m_min[0] + m_max[0]) * 0.5,
                (m_min[1] + m_max[1]) * 0.5,
                (m_min[2] + m_max[2]) * 0.5,
            ];
            // Use a strictly uniform quantization half-extent so the dequantization node scale is
            // isotropic and WebGL's normal matrix (inverse-transpose) never distorts vertex normals.
            let h_uniform = ((m_max[0] - m_min[0]) * 0.5)
                .max((m_max[1] - m_min[1]) * 0.5)
                .max((m_max[2] - m_min[2]) * 0.5)
                .max(1e-6);
            let h = [h_uniform; 3];
            mesh_quant_xform.push(Some((c, h)));
            (c, h)
        } else {
            mesh_quant_xform.push(None);
            ([0.0; 3], [1.0; 3])
        };

        let mut prims_json = Vec::with_capacity(mesh.primitives.len());
        for prim in &mesh.primitives {
            let vcount = prim.vertices.len();
            if vcount == 0 || vcount > MODEL_MAX_VERTICES_PER_PRIMITIVE {
                return Err(err("E_MODEL_BOUNDS", "primitive vertex count out of range"));
            }
            let mut attrs = serde_json::Map::new();

            // POSITION
            if use_q_pos {
                ext_used.insert("KHR_mesh_quantization");
                ext_required.insert("KHR_mesh_quantization");
                let mut pos_buf = Vec::with_capacity(vcount * 8);
                let mut qmin = [i16::MAX; 3];
                let mut qmax = [i16::MIN; 3];
                for v in &prim.vertices {
                    for c in 0..3 {
                        let norm = ((v.pos[c] - center[c]) / half[c]).clamp(-1.0, 1.0);
                        let q = (norm * 32767.0).round().clamp(-32767.0, 32767.0) as i16;
                        qmin[c] = qmin[c].min(q);
                        qmax[c] = qmax[c].max(q);
                        pos_buf.extend_from_slice(&q.to_le_bytes());
                    }
                    // 2-byte zero padding to satisfy glTF 2.0 4-byte vertex alignment (byteStride = 8)
                    pos_buf.extend_from_slice(&[0, 0]);
                }
                let bv = push_aligned_view(&mut bin, &mut views, &pos_buf, Some(8), Some(34962));
                let acc_idx = accessors.len();
                accessors.push(json!({
                    "bufferView": bv,
                    "componentType": 5122,
                    "normalized": true,
                    "count": vcount,
                    "type": "VEC3",
                    "min": [qmin[0], qmin[1], qmin[2]],
                    "max": [qmax[0], qmax[1], qmax[2]],
                }));
                attrs.insert("POSITION".into(), json!(acc_idx));
            } else {
                let mut pos_buf = Vec::with_capacity(vcount * 12);
                let mut pmin = [f32::INFINITY; 3];
                let mut pmax = [f32::NEG_INFINITY; 3];
                for v in &prim.vertices {
                    for c in 0..3 {
                        pmin[c] = pmin[c].min(v.pos[c]);
                        pmax[c] = pmax[c].max(v.pos[c]);
                        pos_buf.extend_from_slice(&v.pos[c].to_le_bytes());
                    }
                }
                let bv = push_aligned_view(&mut bin, &mut views, &pos_buf, Some(12), Some(34962));
                let acc_idx = accessors.len();
                accessors.push(json!({
                    "bufferView": bv,
                    "componentType": 5126,
                    "count": vcount,
                    "type": "VEC3",
                    "min": pmin,
                    "max": pmax,
                }));
                attrs.insert("POSITION".into(), json!(acc_idx));
            }

            // NORMAL
            if prim.has_normals {
                if quantize {
                    ext_used.insert("KHR_mesh_quantization");
                    ext_required.insert("KHR_mesh_quantization");
                    let mut n_buf = Vec::with_capacity(vcount * 4);
                    for v in &prim.vertices {
                        let n = normalize_or_up(v.normal.unwrap_or([0.0, 1.0, 0.0]));
                        for &val in &n {
                            let q =
                                (val.clamp(-1.0, 1.0) * 127.0).round().clamp(-127.0, 127.0) as i8;
                            n_buf.push(q as u8);
                        }
                        // 1-byte zero pad for glTF 2.0 4-byte vertex alignment (byteStride = 4)
                        n_buf.push(0);
                    }
                    let bv = push_aligned_view(&mut bin, &mut views, &n_buf, Some(4), Some(34962));
                    let acc_idx = accessors.len();
                    accessors.push(json!({
                        "bufferView": bv,
                        "componentType": 5120,
                        "normalized": true,
                        "count": vcount,
                        "type": "VEC3",
                    }));
                    attrs.insert("NORMAL".into(), json!(acc_idx));
                } else {
                    let mut n_buf = Vec::with_capacity(vcount * 12);
                    for v in &prim.vertices {
                        let n = normalize_or_up(v.normal.unwrap_or([0.0, 1.0, 0.0]));
                        for &val in &n {
                            n_buf.extend_from_slice(&val.to_le_bytes());
                        }
                    }
                    let bv = push_aligned_view(&mut bin, &mut views, &n_buf, Some(12), Some(34962));
                    let acc_idx = accessors.len();
                    accessors.push(json!({
                        "bufferView": bv,
                        "componentType": 5126,
                        "count": vcount,
                        "type": "VEC3",
                    }));
                    attrs.insert("NORMAL".into(), json!(acc_idx));
                }
            }

            // TEXCOORD_0
            if prim.has_uvs {
                let fits_unit = quantize
                    && prim.vertices.iter().all(|v| {
                        let uv = v.uv.unwrap_or([0.0, 0.0]);
                        (0.0..=1.0).contains(&uv[0]) && (0.0..=1.0).contains(&uv[1])
                    });
                if fits_unit {
                    let mut uv_buf = Vec::with_capacity(vcount * 4);
                    for v in &prim.vertices {
                        let uv = v.uv.unwrap_or([0.0, 0.0]);
                        for &val in &uv {
                            let q =
                                (val.clamp(0.0, 1.0) * 65535.0).round().clamp(0.0, 65535.0) as u16;
                            uv_buf.extend_from_slice(&q.to_le_bytes());
                        }
                    }
                    let bv = push_aligned_view(&mut bin, &mut views, &uv_buf, Some(4), Some(34962));
                    let acc_idx = accessors.len();
                    accessors.push(json!({
                        "bufferView": bv,
                        "componentType": 5123,
                        "normalized": true,
                        "count": vcount,
                        "type": "VEC2",
                    }));
                    attrs.insert("TEXCOORD_0".into(), json!(acc_idx));
                } else {
                    let mut uv_buf = Vec::with_capacity(vcount * 8);
                    for v in &prim.vertices {
                        let uv = v.uv.unwrap_or([0.0, 0.0]);
                        for &val in &uv {
                            uv_buf.extend_from_slice(&val.to_le_bytes());
                        }
                    }
                    let bv = push_aligned_view(&mut bin, &mut views, &uv_buf, Some(8), Some(34962));
                    let acc_idx = accessors.len();
                    accessors.push(json!({
                        "bufferView": bv,
                        "componentType": 5126,
                        "count": vcount,
                        "type": "VEC2",
                    }));
                    attrs.insert("TEXCOORD_0".into(), json!(acc_idx));
                }
            }

            // COLOR_0
            if prim.has_colors {
                let mut col_buf = Vec::with_capacity(vcount * 4);
                for v in &prim.vertices {
                    let col = v.color.unwrap_or([1.0; 4]);
                    for &val in &col {
                        col_buf.push((val.clamp(0.0, 1.0) * 255.0).round() as u8);
                    }
                }
                let bv = push_aligned_view(&mut bin, &mut views, &col_buf, Some(4), Some(34962));
                let acc_idx = accessors.len();
                accessors.push(json!({
                    "bufferView": bv,
                    "componentType": 5121,
                    "normalized": true,
                    "count": vcount,
                    "type": "VEC4",
                }));
                attrs.insert("COLOR_0".into(), json!(acc_idx));
            }

            // JOINTS_0 & WEIGHTS_0
            if prim.has_skin {
                let mut j_buf = Vec::with_capacity(vcount * 4);
                for v in &prim.vertices {
                    let j = v.joints.unwrap_or([0; 4]);
                    for &val in &j {
                        j_buf.push((val.min(255)) as u8);
                    }
                }
                let jbv = push_aligned_view(&mut bin, &mut views, &j_buf, Some(4), Some(34962));
                let jacc = accessors.len();
                accessors.push(json!({
                    "bufferView": jbv,
                    "componentType": 5121,
                    "count": vcount,
                    "type": "VEC4",
                }));
                attrs.insert("JOINTS_0".into(), json!(jacc));

                let mut w_buf = Vec::with_capacity(vcount * 4);
                for v in &prim.vertices {
                    let w = v.weights.unwrap_or([1.0, 0.0, 0.0, 0.0]);
                    let mut q = [
                        (w[0].clamp(0.0, 1.0) * 255.0).round() as u8,
                        (w[1].clamp(0.0, 1.0) * 255.0).round() as u8,
                        (w[2].clamp(0.0, 1.0) * 255.0).round() as u8,
                        (w[3].clamp(0.0, 1.0) * 255.0).round() as u8,
                    ];
                    let sum: u16 = q.iter().map(|&x| u16::from(x)).sum();
                    if sum == 0 {
                        q[0] = 255;
                    } else if sum != 255 {
                        let max_i = (0..4).max_by_key(|&i| q[i]).unwrap_or(0);
                        q[max_i] =
                            (i32::from(q[max_i]) + (255 - i32::from(sum))).clamp(0, 255) as u8;
                    }
                    w_buf.extend_from_slice(&q);
                }
                let wbv = push_aligned_view(&mut bin, &mut views, &w_buf, Some(4), Some(34962));
                let wacc = accessors.len();
                accessors.push(json!({
                    "bufferView": wbv,
                    "componentType": 5121,
                    "normalized": true,
                    "count": vcount,
                    "type": "VEC4",
                }));
                attrs.insert("WEIGHTS_0".into(), json!(wacc));
            }

            // INDICES (u16)
            let mut idx_buf = Vec::with_capacity(prim.indices.len() * 2);
            for &idx in &prim.indices {
                idx_buf.extend_from_slice(&(idx as u16).to_le_bytes());
            }
            let ibv = push_aligned_view(&mut bin, &mut views, &idx_buf, None, Some(34963));
            let iacc = accessors.len();
            accessors.push(json!({
                "bufferView": ibv,
                "componentType": 5123,
                "count": prim.indices.len(),
                "type": "SCALAR",
            }));

            let mut p_obj = json!({
                "attributes": attrs,
                "indices": iacc,
                "mode": 4,
            });
            if let Some(m) = prim.material {
                p_obj["material"] = json!(m);
            }
            prims_json.push(p_obj);
        }
        let mut m_obj = json!({"primitives": prims_json});
        if let Some(ref name) = mesh.name {
            m_obj["name"] = json!(name);
        }
        meshes_json.push(m_obj);
    }

    // Images, samplers, textures
    let mut images_json = Vec::with_capacity(model.images.len());
    for img in &model.images {
        let bv = push_aligned_view(&mut bin, &mut views, &img.bytes, None, None);
        images_json.push(json!({
            "bufferView": bv,
            "mimeType": img.mime,
        }));
    }
    let mut samplers_json: Vec<Value> = Vec::new();
    let mut sampler_map: HashMap<SamplerData, usize> = HashMap::new();
    let mut textures_json: Vec<Value> = Vec::new();
    let mut tex_map: HashMap<(usize, usize), usize> = HashMap::new();

    let mut used_tex_transform = false;
    let mut add_tex_info = |tr: &TextureRef| -> Value {
        let s_idx = *sampler_map.entry(tr.sampler.clone()).or_insert_with(|| {
            let id = samplers_json.len();
            samplers_json.push(json!({
                "magFilter": tr.sampler.mag_filter,
                "minFilter": tr.sampler.min_filter,
                "wrapS": tr.sampler.wrap_s,
                "wrapT": tr.sampler.wrap_t,
            }));
            id
        });
        let t_idx = *tex_map.entry((tr.image, s_idx)).or_insert_with(|| {
            let id = textures_json.len();
            textures_json.push(json!({
                "source": tr.image,
                "sampler": s_idx,
            }));
            id
        });
        let mut info = json!({"index": t_idx});
        if tr.has_transform() {
            used_tex_transform = true;
            let mut ext = serde_json::Map::new();
            if tr.offset != [0.0, 0.0] {
                ext.insert("offset".into(), json!(tr.offset));
            }
            if tr.scale != [1.0, 1.0] {
                ext.insert("scale".into(), json!(tr.scale));
            }
            if tr.rotation != 0.0 {
                ext.insert("rotation".into(), json!(tr.rotation));
            }
            info["extensions"] = json!({"KHR_texture_transform": ext});
        }
        info
    };

    // Materials
    let mut materials_json = Vec::with_capacity(model.materials.len());
    let mut used_unlit = false;
    let mut used_emissive_strength = false;
    for mat in &model.materials {
        let mut pbr = serde_json::Map::new();
        if mat.base_color_factor != [1.0, 1.0, 1.0, 1.0] {
            pbr.insert("baseColorFactor".into(), json!(mat.base_color_factor));
        }
        if let Some(ref tr) = mat.base_color_texture {
            pbr.insert("baseColorTexture".into(), add_tex_info(tr));
        }
        pbr.insert("metallicFactor".into(), json!(mat.metallic_factor));
        pbr.insert("roughnessFactor".into(), json!(mat.roughness_factor));
        if let Some(ref tr) = mat.metallic_roughness_texture {
            pbr.insert("metallicRoughnessTexture".into(), add_tex_info(tr));
        }
        let mut m_obj = serde_json::Map::new();
        if let Some(ref name) = mat.name {
            m_obj.insert("name".into(), json!(name));
        }
        m_obj.insert("pbrMetallicRoughness".into(), Value::Object(pbr));
        if let Some((ref tr, scale)) = mat.normal_texture {
            let mut info = add_tex_info(tr);
            if (scale - 1.0).abs() > 1e-6 {
                info["scale"] = json!(scale);
            }
            m_obj.insert("normalTexture".into(), info);
        }
        if let Some((ref tr, strength)) = mat.occlusion_texture {
            let mut info = add_tex_info(tr);
            if (strength - 1.0).abs() > 1e-6 {
                info["strength"] = json!(strength);
            }
            m_obj.insert("occlusionTexture".into(), info);
        }
        if mat.emissive_factor != [0.0, 0.0, 0.0] {
            m_obj.insert("emissiveFactor".into(), json!(mat.emissive_factor));
        }
        if let Some(ref tr) = mat.emissive_texture {
            m_obj.insert("emissiveTexture".into(), add_tex_info(tr));
        }
        if mat.alpha_mode != "OPAQUE" {
            m_obj.insert("alphaMode".into(), json!(mat.alpha_mode));
            if mat.alpha_mode == "MASK" && (mat.alpha_cutoff - 0.5).abs() > 1e-6 {
                m_obj.insert("alphaCutoff".into(), json!(mat.alpha_cutoff));
            }
        }
        if mat.double_sided {
            m_obj.insert("doubleSided".into(), json!(true));
        }
        let mut m_ext = serde_json::Map::new();
        if mat.unlit {
            used_unlit = true;
            m_ext.insert("KHR_materials_unlit".into(), json!({}));
        }
        if (mat.emissive_strength - 1.0).abs() > 1e-6 {
            used_emissive_strength = true;
            m_ext.insert(
                "KHR_materials_emissive_strength".into(),
                json!({"emissiveStrength": mat.emissive_strength}),
            );
        }
        if !m_ext.is_empty() {
            m_obj.insert("extensions".into(), Value::Object(m_ext));
        }
        materials_json.push(Value::Object(m_obj));
    }
    if used_tex_transform {
        ext_used.insert("KHR_texture_transform");
        ext_required.insert("KHR_texture_transform");
    }
    if used_unlit {
        ext_used.insert("KHR_materials_unlit");
    }
    if used_emissive_strength {
        ext_used.insert("KHR_materials_emissive_strength");
    }

    // Emit nodes — placing quantization AABB dequantization transform onto a dedicated unnamed
    // child node so every named selectable subNode preserves its exact authored transform & pivot!
    let mut nodes_json: Vec<Value> = Vec::with_capacity(model.nodes.len() + quantizable_mesh_nodes);
    let mut extra_children: Vec<(usize, Value)> = Vec::new();
    for (idx, nd) in model.nodes.iter().enumerate() {
        let mut obj = serde_json::Map::new();
        if let Some(ref name) = nd.name {
            obj.insert("name".into(), json!(name));
        }
        if let Some(m) = nd.matrix {
            obj.insert("matrix".into(), json!(m));
        } else {
            if nd.translation != [0.0, 0.0, 0.0] {
                obj.insert("translation".into(), json!(nd.translation));
            }
            if nd.rotation != [0.0, 0.0, 0.0, 1.0] {
                obj.insert("rotation".into(), json!(nd.rotation));
            }
            if nd.scale != [1.0, 1.0, 1.0] {
                obj.insert("scale".into(), json!(nd.scale));
            }
        }
        let mut children = nd.children.clone();
        if let Some(m_idx) = nd.mesh {
            if let Some((center, half)) = mesh_quant_xform[m_idx] {
                let child_idx = model.nodes.len() + extra_children.len();
                let mut q_node = serde_json::Map::new();
                q_node.insert("mesh".into(), json!(m_idx));
                if center != [0.0, 0.0, 0.0] {
                    q_node.insert("translation".into(), json!(center));
                }
                if half != [1.0, 1.0, 1.0] {
                    q_node.insert("scale".into(), json!(half));
                }
                extra_children.push((idx, Value::Object(q_node)));
                children.push(child_idx);
            } else {
                obj.insert("mesh".into(), json!(m_idx));
                if let Some(s_idx) = nd.skin {
                    obj.insert("skin".into(), json!(s_idx));
                }
            }
        }
        if !children.is_empty() {
            obj.insert("children".into(), json!(children));
        }
        nodes_json.push(Value::Object(obj));
    }
    for (_, child_val) in extra_children {
        nodes_json.push(child_val);
    }

    // Emit skins
    let mut skins_json = Vec::with_capacity(model.skins.len());
    for skin in &model.skins {
        let mut ibm_buf = Vec::with_capacity(skin.inverse_bind_matrices.len() * 64);
        for m in &skin.inverse_bind_matrices {
            for &val in m {
                ibm_buf.extend_from_slice(&val.to_le_bytes());
            }
        }
        let ibm_bv = push_aligned_view(&mut bin, &mut views, &ibm_buf, None, None);
        let ibm_acc = accessors.len();
        accessors.push(json!({
            "bufferView": ibm_bv,
            "componentType": 5126,
            "count": skin.inverse_bind_matrices.len(),
            "type": "MAT4",
        }));
        let mut s_obj = serde_json::Map::new();
        if let Some(ref name) = skin.name {
            s_obj.insert("name".into(), json!(name));
        }
        s_obj.insert("joints".into(), json!(skin.joints));
        if let Some(skel) = skin.skeleton {
            s_obj.insert("skeleton".into(), json!(skel));
        }
        s_obj.insert("inverseBindMatrices".into(), json!(ibm_acc));
        skins_json.push(Value::Object(s_obj));
    }

    // Emit animations
    let mut animations_json = Vec::with_capacity(model.animations.len());
    for clip in &model.animations {
        let mut samplers = Vec::with_capacity(clip.tracks.len());
        let mut channels = Vec::with_capacity(clip.tracks.len());
        for track in &clip.tracks {
            if track.times.is_empty() {
                continue;
            }
            let mut t_buf = Vec::with_capacity(track.times.len() * 4);
            let mut t_min = f32::INFINITY;
            let mut t_max = f32::NEG_INFINITY;
            for &t in &track.times {
                t_min = t_min.min(t);
                t_max = t_max.max(t);
                t_buf.extend_from_slice(&t.to_le_bytes());
            }
            let t_bv = push_aligned_view(&mut bin, &mut views, &t_buf, None, None);
            let t_acc = accessors.len();
            accessors.push(json!({
                "bufferView": t_bv,
                "componentType": 5126,
                "count": track.times.len(),
                "type": "SCALAR",
                "min": [t_min],
                "max": [t_max],
            }));

            let mut v_buf = Vec::with_capacity(track.values.len() * 4);
            for &v in &track.values {
                v_buf.extend_from_slice(&v.to_le_bytes());
            }
            let v_bv = push_aligned_view(&mut bin, &mut views, &v_buf, None, None);
            let v_acc = accessors.len();
            accessors.push(json!({
                "bufferView": v_bv,
                "componentType": 5126,
                "count": track.times.len(),
                "type": if track.path == AnimPath::Rotation { "VEC4" } else { "VEC3" },
            }));

            let s_idx = samplers.len();
            samplers.push(json!({
                "input": t_acc,
                "output": v_acc,
                "interpolation": track.interpolation.as_str(),
            }));
            channels.push(json!({
                "sampler": s_idx,
                "target": {
                    "node": track.node,
                    "path": track.path.as_str(),
                },
            }));
        }
        if !channels.is_empty() {
            animations_json.push(json!({
                "name": clip.name,
                "samplers": samplers,
                "channels": channels,
            }));
        }
    }

    let mut doc = serde_json::Map::new();
    doc.insert(
        "asset".into(),
        json!({"version": "2.0", "generator": "tora-asset-pipeline"}),
    );
    if !ext_used.is_empty() {
        doc.insert(
            "extensionsUsed".into(),
            json!(ext_used.into_iter().collect::<Vec<_>>()),
        );
    }
    if !ext_required.is_empty() {
        doc.insert(
            "extensionsRequired".into(),
            json!(ext_required.into_iter().collect::<Vec<_>>()),
        );
    }
    doc.insert("scene".into(), json!(0));
    doc.insert("scenes".into(), json!([{"nodes": model.roots}]));
    doc.insert("nodes".into(), Value::Array(nodes_json));
    doc.insert("meshes".into(), Value::Array(meshes_json));
    if !skins_json.is_empty() {
        doc.insert("skins".into(), Value::Array(skins_json));
    }
    if !animations_json.is_empty() {
        doc.insert("animations".into(), Value::Array(animations_json));
    }
    if !materials_json.is_empty() {
        doc.insert("materials".into(), Value::Array(materials_json));
    }
    if !textures_json.is_empty() {
        doc.insert("textures".into(), Value::Array(textures_json));
    }
    if !samplers_json.is_empty() {
        doc.insert("samplers".into(), Value::Array(samplers_json));
    }
    if !images_json.is_empty() {
        doc.insert("images".into(), Value::Array(images_json));
    }
    doc.insert("accessors".into(), Value::Array(accessors));
    doc.insert("bufferViews".into(), Value::Array(views));
    doc.insert("buffers".into(), json!([{"byteLength": bin.len()}]));

    glb::write(&Value::Object(doc), &bin)
}

pub(super) fn optimize_scene_model(
    model: SceneModel,
    options: &OptimizeModelOptions,
) -> Result<OptimizedModel3d> {
    optimize_scene_model_with_cap(model, options, DELIVERY_BYTES)
}

pub(super) fn optimize_scene_model_with_cap(
    mut model: SceneModel,
    options: &OptimizeModelOptions,
    hard_cap_bytes: usize,
) -> Result<OptimizedModel3d> {
    let (original_triangles, original_vertices) = count_stats(&model);
    let preserve_named = options.preserve_named_nodes.unwrap_or(true);
    let preserve_set: BTreeSet<String> = options.preserve_nodes.iter().cloned().collect();
    let exact_mode = options.mode == OptimizeMode::Lossless;

    let mut base_ops = Vec::new();
    collapse_unnamed_wrappers(&mut model, &preserve_set, preserve_named);
    for mesh in &mut model.meshes {
        for prim in &mut mesh.primitives {
            let mat = prim.material.and_then(|i| model.materials.get(i));
            weld_and_clean_primitive(prim, mat, exact_mode);
        }
        merge_same_material_primitives(mesh);
    }
    base_ops.push("topology:node-preserving-weld-merge".into());
    if !exact_mode {
        prune_animations(&mut model, &mut base_ops)?;
    }
    if let Some(target_tris) = options.target_triangles
        && !exact_mode
        && !options.preserve_geometry
    {
        let (before_t, after_t) =
            simplify::simplify_scene_model(&mut model, target_tris, options.max_geometric_error);
        if after_t < before_t {
            base_ops.push(format!("qem:simplify:{before_t}->{after_t}-tris"));
        }
    }

    let soft_target = options
        .target_bytes
        .unwrap_or(MODEL_SOFT_BYTES)
        .min(hard_cap_bytes);
    let initial_side = options
        .max_texture_side
        .unwrap_or(MODEL_MAX_TEXTURE_SIDE)
        .clamp(16, MODEL_MAX_TEXTURE_SIDE);

    let quantize = options.mode == OptimizeMode::Auto;
    let ladder: Vec<(u32, u8)> = if exact_mode || options.preserve_resolution {
        vec![(initial_side, 88)]
    } else {
        let mut steps = vec![(initial_side, 88)];
        for &(side, q) in &[
            (768_u32, 84_u8),
            (512, 82),
            (384, 78),
            (256, 74),
            (192, 70),
            (128, 66),
        ] {
            if side < initial_side || q < 88 {
                let capped = side.min(initial_side);
                if steps.last().is_none_or(|&(ps, pq)| ps != capped || pq != q) {
                    steps.push((capped, q));
                }
            }
        }
        steps
    };

    let mut best_attempt: Option<(Vec<u8>, Vec<String>)> = None;
    let mut last_tex_model: Option<(SceneModel, Vec<String>)> = None;
    for &(side, jpeg_q) in &ladder {
        let mut candidate = model.clone();
        let mut attempt_ops = base_ops.clone();
        optimize_textures(
            &mut candidate,
            options.mode,
            side,
            options.preserve_resolution,
            jpeg_q,
            &mut attempt_ops,
        )?;
        if quantize {
            attempt_ops.push("quantize:KHR_mesh_quantization(i16-pos/i8-norm/u16-uv)".into());
        }
        let glb_bytes = emit_glb(&candidate, quantize)?;
        let len = glb_bytes.len();
        best_attempt = Some((glb_bytes, attempt_ops.clone()));
        last_tex_model = Some((candidate, attempt_ops));
        if len <= soft_target {
            break;
        }
    }

    // Step 3 (auto budget ladder): if still over soft_target and geometry reduction is permitted,
    // apply progressive QEM simplification (0.75 -> 0.50 -> 0.35) bounded by geometric error.
    if !exact_mode
        && !options.preserve_geometry
        && options.target_triangles.is_none()
        && best_attempt
            .as_ref()
            .is_some_and(|(b, _)| b.len() > soft_target)
        && let Some((tex_model, tex_ops)) = last_tex_model
    {
        let (base_tris, _) = count_stats(&tex_model);
        if base_tris > 200 {
            let err_ratio = options.max_geometric_error.or(Some(0.005));
            for ratio in [0.82_f32, 0.65, 0.48] {
                let mut q_candidate = tex_model.clone();
                let target_tris = ((base_tris as f32 * ratio).round() as u32).max(32);
                let (b_t, a_t) =
                    simplify::simplify_scene_model(&mut q_candidate, target_tris, err_ratio);
                if a_t < b_t {
                    let mut q_ops = tex_ops.clone();
                    q_ops.push(format!("qem:auto:{b_t}->{a_t}-tris"));
                    let glb_bytes = emit_glb(&q_candidate, quantize)?;
                    let len = glb_bytes.len();
                    if best_attempt
                        .as_ref()
                        .is_none_or(|(prev, _)| len < prev.len())
                    {
                        best_attempt = Some((glb_bytes, q_ops));
                    }
                    if len <= soft_target {
                        break;
                    }
                }
            }
        }
    }

    let (bytes, operations) = best_attempt.ok_or_else(|| err("E_MODEL_CORRUPT", "no output"))?;
    if bytes.len() > hard_cap_bytes {
        return Err(err(
            "E_NATIVE_ASSET_SIZE",
            format!(
                "optimized GLB {} bytes exceeds {hard_cap_bytes} byte limit",
                bytes.len()
            ),
        ));
    }
    let facts = validate_glb_with_limit(&bytes, hard_cap_bytes)?;
    let mut warnings = Vec::new();
    if facts.triangles > 15_000 {
        warnings.push(format!(
            "High triangle count ({}) may impact low-end mobile ad WebViews.",
            facts.triangles
        ));
    }

    Ok(OptimizedModel3d {
        bytes,
        mime: "model/gltf-binary".into(),
        original_triangles,
        triangles: facts.triangles,
        original_vertices,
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
        operations,
        warnings,
    })
}
