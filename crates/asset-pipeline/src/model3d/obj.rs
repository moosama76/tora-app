//! Pure-Rust Wavefront OBJ + MTL parser producing Tora SceneModel IR.
use super::{
    ImageData, MODEL_MAX_SOURCE_BYTES, MaterialData, MeshData, NodeData, PrimitiveData, SceneModel,
    TextureRef, Vertex, normalize_or_up, resolve_relative_path, srgb_to_linear,
};
use crate::{Result, err, hash, read_source_with_limit};
use std::collections::BTreeMap;
use std::path::Path;

fn resolve_obj_index(raw: &str, len: usize) -> Result<Option<usize>> {
    if raw.is_empty() {
        return Ok(None);
    }
    let idx: isize = raw
        .parse()
        .map_err(|_| err("E_MODEL_CORRUPT", format!("invalid OBJ index: {raw}")))?;
    let resolved = if idx > 0 {
        idx - 1
    } else if idx < 0 {
        len as isize + idx
    } else {
        return Err(err("E_MODEL_CORRUPT", "zero OBJ index"));
    };
    if resolved < 0 || (resolved as usize) >= len {
        return Err(err("E_MODEL_BOUNDS", format!("OBJ index out of range: {raw}")));
    }
    Ok(Some(resolved as usize))
}

fn parse_f32(tok: &str) -> Result<f32> {
    let v: f32 = tok
        .parse()
        .map_err(|_| err("E_MODEL_CORRUPT", format!("invalid OBJ float: {tok}")))?;
    if !v.is_finite() {
        return Err(err("E_MODEL_BOUNDS", "non-finite OBJ float"));
    }
    Ok(v)
}

fn load_texture_image(
    root: &Path,
    base_dir: Option<&str>,
    tex_ref: &str,
    images: &mut Vec<ImageData>,
    image_by_path: &mut BTreeMap<String, usize>,
    deps: &mut BTreeMap<String, (usize, String)>,
) -> Result<usize> {
    let rel = resolve_relative_path(base_dir, tex_ref)?;
    if let Some(&idx) = image_by_path.get(&rel) {
        return Ok(idx);
    }
    let bytes = read_source_with_limit(root, &rel, MODEL_MAX_SOURCE_BYTES)?;
    let mime = match image::guess_format(&bytes).map_err(|e| err("E_MODEL_TEXTURE", e))? {
        image::ImageFormat::Png => "image/png",
        image::ImageFormat::Jpeg => "image/jpeg",
        _ => return Err(err("E_MODEL_TEXTURE", format!("unsupported MTL texture format: {rel}"))),
    };
    deps.insert(
        rel.clone(),
        (bytes.len(), format!("sha256:{}", hash(&bytes))),
    );
    let idx = images.len();
    images.push(ImageData {
        bytes,
        mime: mime.to_owned(),
    });
    image_by_path.insert(rel, idx);
    Ok(idx)
}

fn extract_mtl_map_slice(rest: &str) -> String {
    let tokens: Vec<&str> = rest.split_whitespace().collect();
    if tokens.is_empty() {
        return String::new();
    }
    let mut i = 0;
    while i < tokens.len() {
        let t = tokens[i];
        if t.starts_with('-') {
            i += match t {
                "-o" | "-s" | "-t" => 4,
                "-mm" => 3,
                "-bm" | "-boost" | "-clamp" | "-imfchan" | "-texres" | "-blendu" | "-blendv" => 2,
                _ => 1,
            };
        } else {
            return tokens[i..].join(" ");
        }
    }
    tokens[tokens.len() - 1].to_owned()
}

fn parse_mtl(
    root: &Path,
    mtl_rel: &str,
    materials: &mut Vec<MaterialData>,
    material_by_name: &mut BTreeMap<String, usize>,
    images: &mut Vec<ImageData>,
    image_by_path: &mut BTreeMap<String, usize>,
    deps: &mut BTreeMap<String, (usize, String)>,
) -> Result<()> {
    let bytes = read_source_with_limit(root, mtl_rel, MODEL_MAX_SOURCE_BYTES)?;
    deps.insert(
        mtl_rel.to_owned(),
        (bytes.len(), format!("sha256:{}", hash(&bytes))),
    );
    let text = std::str::from_utf8(&bytes).map_err(|_| err("E_MODEL_CORRUPT", "MTL is not UTF-8"))?;
    let mtl_dir = Path::new(mtl_rel)
        .parent()
        .and_then(|p| {
            let s = p.to_str().unwrap_or("");
            if s.is_empty() { None } else { Some(s) }
        });

    let mut current: Option<usize> = None;
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split_whitespace();
        let Some(tag) = parts.next() else {
            continue;
        };
        match tag {
            "newmtl" => {
                let name = line[tag.len()..].trim();
                if name.is_empty() {
                    continue;
                }
                let idx = if let Some(&existing) = material_by_name.get(name) {
                    existing
                } else {
                    let idx = materials.len();
                    materials.push(MaterialData {
                        name: Some(name.to_owned()),
                        ..MaterialData::default()
                    });
                    material_by_name.insert(name.to_owned(), idx);
                    idx
                };
                current = Some(idx);
            }
            "Kd" => {
                if let Some(idx) = current {
                    let nums: Vec<&str> = parts.collect();
                    if nums.len() >= 3 {
                        let r = srgb_to_linear(parse_f32(nums[0])?);
                        let g = srgb_to_linear(parse_f32(nums[1])?);
                        let b = srgb_to_linear(parse_f32(nums[2])?);
                        let a = materials[idx].base_color_factor[3];
                        materials[idx].base_color_factor = [r, g, b, a];
                    }
                }
            }
            "Ke" => {
                if let Some(idx) = current {
                    let nums: Vec<&str> = parts.collect();
                    if nums.len() >= 3 {
                        materials[idx].emissive_factor = [
                            srgb_to_linear(parse_f32(nums[0])?),
                            srgb_to_linear(parse_f32(nums[1])?),
                            srgb_to_linear(parse_f32(nums[2])?),
                        ];
                    }
                }
            }
            "d" => {
                if let Some(idx) = current
                    && let Some(tok) = parts.next()
                {
                    let alpha = parse_f32(tok)?.clamp(0.0, 1.0);
                    materials[idx].base_color_factor[3] = alpha;
                    if alpha < 0.999 {
                        materials[idx].alpha_mode = "BLEND".into();
                    }
                }
            }
            "Tr" => {
                if let Some(idx) = current
                    && let Some(tok) = parts.next()
                {
                    let alpha = (1.0 - parse_f32(tok)?).clamp(0.0, 1.0);
                    materials[idx].base_color_factor[3] = alpha;
                    if alpha < 0.999 {
                        materials[idx].alpha_mode = "BLEND".into();
                    }
                }
            }
            "Ns" => {
                if let Some(idx) = current
                    && let Some(tok) = parts.next()
                {
                    let ns = parse_f32(tok)?.max(0.0);
                    materials[idx].roughness_factor = (2.0 / (ns + 2.0)).sqrt().clamp(0.05, 1.0);
                }
            }
            "Pr" => {
                if let Some(idx) = current
                    && let Some(tok) = parts.next()
                {
                    materials[idx].roughness_factor = parse_f32(tok)?.clamp(0.0, 1.0);
                }
            }
            "Pm" => {
                if let Some(idx) = current
                    && let Some(tok) = parts.next()
                {
                    materials[idx].metallic_factor = parse_f32(tok)?.clamp(0.0, 1.0);
                }
            }
            "map_Kd" => {
                if let Some(idx) = current {
                    let path = extract_mtl_map_slice(line[tag.len()..].trim());
                    if !path.is_empty() {
                        let img_idx = load_texture_image(
                            root,
                            mtl_dir,
                            &path,
                            images,
                            image_by_path,
                            deps,
                        )?;
                        materials[idx].base_color_texture = Some(TextureRef::identity(img_idx));
                    }
                }
            }
            "map_Ke" => {
                if let Some(idx) = current {
                    let path = extract_mtl_map_slice(line[tag.len()..].trim());
                    if !path.is_empty() {
                        let img_idx = load_texture_image(
                            root,
                            mtl_dir,
                            &path,
                            images,
                            image_by_path,
                            deps,
                        )?;
                        materials[idx].emissive_texture = Some(TextureRef::identity(img_idx));
                        if materials[idx].emissive_factor == [0.0, 0.0, 0.0] {
                            materials[idx].emissive_factor = [1.0, 1.0, 1.0];
                        }
                    }
                }
            }
            "map_Bump" | "bump" | "norm" => {
                if let Some(idx) = current {
                    let path = extract_mtl_map_slice(line[tag.len()..].trim());
                    if !path.is_empty() {
                        let img_idx = load_texture_image(
                            root,
                            mtl_dir,
                            &path,
                            images,
                            image_by_path,
                            deps,
                        )?;
                        materials[idx].normal_texture = Some((TextureRef::identity(img_idx), 1.0));
                    }
                }
            }
            _ => {}
        }
    }
    Ok(())
}

type ObjVertexKey = (usize, Option<usize>, Option<usize>);
type MaterialMeshBucket = (Vec<Vertex>, Vec<u32>, BTreeMap<ObjVertexKey, u32>);

struct PartBuilder {
    name: Option<String>,
    by_material: BTreeMap<Option<usize>, MaterialMeshBucket>,
}

impl PartBuilder {
    fn new(name: Option<String>) -> Self {
        Self {
            name,
            by_material: BTreeMap::new(),
        }
    }
    fn is_empty(&self) -> bool {
        self.by_material.values().all(|(_, idx, _)| idx.is_empty())
    }
}

pub(super) fn import_obj(
    bytes: &[u8],
    root: Option<&Path>,
    base_dir: Option<&str>,
    deps: &mut BTreeMap<String, (usize, String)>,
) -> Result<SceneModel> {
    let text = std::str::from_utf8(bytes).map_err(|_| err("E_MODEL_CORRUPT", "OBJ is not UTF-8"))?;

    let mut positions: Vec<[f32; 3]> = Vec::new();
    let mut normals: Vec<[f32; 3]> = Vec::new();
    let mut uvs: Vec<[f32; 2]> = Vec::new();

    let mut materials: Vec<MaterialData> = Vec::new();
    let mut material_by_name: BTreeMap<String, usize> = BTreeMap::new();
    let mut images: Vec<ImageData> = Vec::new();
    let mut image_by_path: BTreeMap<String, usize> = BTreeMap::new();

    let mut parts: Vec<PartBuilder> = vec![PartBuilder::new(None)];
    let mut current_part = 0usize;
    let mut current_material: Option<usize> = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut iter = line.split_whitespace();
        let Some(tag) = iter.next() else {
            continue;
        };
        match tag {
            "mtllib" => {
                let mtl_name = line[tag.len()..].trim();
                if mtl_name.is_empty() {
                    continue;
                }
                let Some(dir_root) = root else {
                    return Err(err(
                        "E_MODEL_EXTERNAL_DEPS",
                        "OBJ references external MTL library; prepare via prep_assets / prep-3d",
                    ));
                };
                let mtl_rel = resolve_relative_path(base_dir, mtl_name)?;
                parse_mtl(
                    dir_root,
                    &mtl_rel,
                    &mut materials,
                    &mut material_by_name,
                    &mut images,
                    &mut image_by_path,
                    deps,
                )?;
            }
            "usemtl" => {
                let name = line[tag.len()..].trim();
                if let Some(&idx) = material_by_name.get(name) {
                    current_material = Some(idx);
                } else if !name.is_empty() {
                    // Create a named default material if OBJ references usemtl without mtllib
                    let idx = materials.len();
                    materials.push(MaterialData {
                        name: Some(name.to_owned()),
                        ..MaterialData::default()
                    });
                    material_by_name.insert(name.to_owned(), idx);
                    current_material = Some(idx);
                }
            }
            "o" | "g" => {
                let name = line[tag.len()..].trim();
                if name.is_empty() {
                    continue;
                }
                if parts[current_part].is_empty() {
                    parts[current_part].name = Some(name.to_owned());
                } else {
                    parts.push(PartBuilder::new(Some(name.to_owned())));
                    current_part = parts.len() - 1;
                }
            }
            "v" => {
                let coords: Vec<&str> = iter.collect();
                if coords.len() < 3 {
                    return Err(err("E_MODEL_CORRUPT", "truncated OBJ vertex"));
                }
                positions.push([
                    parse_f32(coords[0])?,
                    parse_f32(coords[1])?,
                    parse_f32(coords[2])?,
                ]);
            }
            "vn" => {
                let coords: Vec<&str> = iter.collect();
                if coords.len() < 3 {
                    return Err(err("E_MODEL_CORRUPT", "truncated OBJ normal"));
                }
                normals.push(normalize_or_up([
                    parse_f32(coords[0])?,
                    parse_f32(coords[1])?,
                    parse_f32(coords[2])?,
                ]));
            }
            "vt" => {
                let coords: Vec<&str> = iter.collect();
                if coords.len() < 2 {
                    return Err(err("E_MODEL_CORRUPT", "truncated OBJ uv"));
                }
                // Flip V from OBJ bottom-left convention to glTF 2.0 top-left convention.
                uvs.push([parse_f32(coords[0])?, 1.0 - parse_f32(coords[1])?]);
            }
            "f" => {
                let tokens: Vec<&str> = iter.collect();
                if tokens.len() < 3 {
                    continue;
                }
                let mut corners: Vec<(usize, Option<usize>, Option<usize>)> =
                    Vec::with_capacity(tokens.len());
                for tok in tokens {
                    let mut segs = tok.split('/');
                    let vi = resolve_obj_index(segs.next().unwrap_or(""), positions.len())?
                        .ok_or_else(|| err("E_MODEL_CORRUPT", "missing OBJ vertex index"))?;
                    let ti = segs
                        .next()
                        .map(|s| resolve_obj_index(s, uvs.len()))
                        .transpose()?
                        .flatten();
                    let ni = segs
                        .next()
                        .map(|s| resolve_obj_index(s, normals.len()))
                        .transpose()?
                        .flatten();
                    corners.push((vi, ti, ni));
                }
                let entry = parts[current_part]
                    .by_material
                    .entry(current_material)
                    .or_insert_with(|| (Vec::new(), Vec::new(), BTreeMap::new()));
                // Compute fallback face normal if any corner lacks vn
                let p0 = positions[corners[0].0];
                let p1 = positions[corners[1].0];
                let p2 = positions[corners[2].0];
                let e1 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
                let e2 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
                let face_normal = normalize_or_up([
                    e1[1] * e2[2] - e1[2] * e2[1],
                    e1[2] * e2[0] - e1[0] * e2[2],
                    e1[0] * e2[1] - e1[1] * e2[0],
                ]);
                let mut face_indices = Vec::with_capacity(corners.len());
                for key in corners {
                    let idx = if let Some(&existing) = entry.2.get(&key) {
                        existing
                    } else {
                        let pos = positions[key.0];
                        let normal = Some(key.2.map(|i| normals[i]).unwrap_or(face_normal));
                        let uv = key.1.map(|i| uvs[i]);
                        let idx = entry.0.len() as u32;
                        entry.0.push(Vertex {
                            pos,
                            normal,
                            uv,
                            color: None,
                            joints: None,
                            weights: None,
                        });
                        if key.2.is_some() {
                            entry.2.insert(key, idx);
                        }
                        idx
                    };
                    face_indices.push(idx);
                }
                for k in 1..face_indices.len() - 1 {
                    entry.1.extend_from_slice(&[
                        face_indices[0],
                        face_indices[k],
                        face_indices[k + 1],
                    ]);
                }
            }
            _ => {}
        }
    }

    if materials.is_empty() {
        materials.push(MaterialData::default());
    }

    let mut nodes = Vec::new();
    let mut roots = Vec::new();
    let mut meshes = Vec::new();

    for part in parts {
        if part.is_empty() {
            continue;
        }
        let mut primitives = Vec::new();
        for (mat_opt, (verts, indices, _)) in part.by_material {
            if indices.is_empty() {
                continue;
            }
            let has_uvs = verts.iter().any(|v| v.uv.is_some());
            primitives.push(PrimitiveData {
                vertices: verts,
                indices,
                material: Some(mat_opt.unwrap_or(0)),
                has_normals: true,
                has_uvs,
                has_colors: false,
                has_skin: false,
            });
        }
        if primitives.is_empty() {
            continue;
        }
        let mesh_idx = meshes.len();
        meshes.push(MeshData {
            name: part.name.clone(),
            primitives,
        });
        let node_idx = nodes.len();
        nodes.push(NodeData {
            name: part.name,
            mesh: Some(mesh_idx),
            ..NodeData::default()
        });
        roots.push(node_idx);
    }

    if meshes.is_empty() {
        return Err(err("E_MODEL_BOUNDS", "OBJ contains no triangle geometry"));
    }

    Ok(SceneModel {
        nodes,
        roots,
        meshes,
        materials,
        images,
        skins: Vec::new(),
        animations: Vec::new(),
    })
}
