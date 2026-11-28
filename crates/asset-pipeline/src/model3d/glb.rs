use crate::{Result, err};
use serde_json::Value;
use std::collections::{BTreeSet, HashSet};

const EXTENSIONS: &[&str] = &[
    "KHR_mesh_quantization", "KHR_materials_unlit", "KHR_texture_transform",
    "KHR_materials_emissive_strength",
];

pub(super) fn invalid(detail: &str) -> crate::AssetError {
    err("E_MODEL_CORRUPT", detail)
}

pub(super) fn number(value: &Value) -> Result<usize> {
    value.as_u64().and_then(|n| n.try_into().ok()).ok_or_else(|| invalid("expected unsigned integer"))
}

pub(super) fn offset(value: &Value) -> Result<usize> {
    if value.is_null() { Ok(0) } else { number(value) }
}

pub(super) fn entries<'a>(json: &'a Value, key: &str) -> Result<&'a [Value]> {
    match json.get(key) {
        None => Ok(&[]),
        Some(v) => v.as_array().map(Vec::as_slice).ok_or_else(|| invalid("expected array")),
    }
}

pub(super) fn entry<'a>(array: &'a [Value], index: &Value) -> Result<&'a Value> {
    array.get(number(index)?).ok_or_else(|| invalid("index out of range"))
}

pub(super) fn parse(bytes: &[u8]) -> Result<(Value, &[u8])> {
    fn chunk(bytes: &[u8], offset: usize) -> Result<(u32, &[u8], usize)> {
        let header = bytes.get(offset..offset + 8).ok_or_else(|| invalid("truncated chunk header"))?;
        let len = u32::from_le_bytes(header[..4].try_into().unwrap()) as usize;
        let kind = u32::from_le_bytes(header[4..].try_into().unwrap());
        let end = (offset + 8).checked_add(len).ok_or_else(|| invalid("chunk overflow"))?;
        if !len.is_multiple_of(4) { return Err(invalid("unaligned chunk")); }
        Ok((kind, bytes.get(offset + 8..end).ok_or_else(|| invalid("truncated chunk"))?, end))
    }
    if bytes.len() < 20 || &bytes[..8] != b"glTF\x02\0\0\0"
        || u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize != bytes.len() {
        return Err(invalid("invalid GLB header"));
    }
    let (kind, json, next) = chunk(bytes, 12)?;
    if kind != 0x4e4f534a { return Err(invalid("missing JSON chunk")); }
    let json = serde_json::from_slice(json).map_err(|e| err("E_MODEL_CORRUPT", e))?;
    if next == bytes.len() { return Ok((json, &[])); }
    let (kind, bin, end) = chunk(bytes, next)?;
    if kind != 0x004e4942 || end != bytes.len() { return Err(invalid("unexpected chunk")); }
    Ok((json, bin))
}

pub(super) fn write(json: &Value, bin: &[u8]) -> Result<Vec<u8>> {
    let mut json = serde_json::to_vec(json).map_err(|e| err("E_MODEL_CORRUPT", e))?;
    json.resize(json.len().next_multiple_of(4), b' ');
    let len = 20 + json.len() + if bin.is_empty() { 0 } else { 8 + bin.len().next_multiple_of(4) };
    let mut out = Vec::with_capacity(len);
    out.extend_from_slice(b"glTF\x02\0\0\0");
    out.extend_from_slice(&(len as u32).to_le_bytes());
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(b"JSON");
    out.extend(json);
    if !bin.is_empty() {
        out.extend_from_slice(&(bin.len().next_multiple_of(4) as u32).to_le_bytes());
        out.extend_from_slice(b"BIN\0");
        out.extend_from_slice(bin);
        out.resize(len, 0);
    }
    Ok(out)
}

pub(super) fn view<'a>(json: &Value, bin: &'a [u8], index: &Value) -> Result<(&'a [u8], usize)> {
    let definition = entry(entries(json, "bufferViews")?, index)?;
    let start = offset(&definition["byteOffset"])?;
    let len = number(&definition["byteLength"])?;
    let end = start.checked_add(len).ok_or_else(|| invalid("view overflow"))?;
    let stride = offset(&definition["byteStride"])?;
    if start % 4 != 0 || definition["buffer"] != 0 || len == 0
        || (stride != 0 && (!(4..=252).contains(&stride) || stride % 4 != 0)) {
        return Err(invalid("invalid buffer view layout"));
    }
    Ok((bin.get(start..end).ok_or_else(|| invalid("view out of range"))?, stride))
}

pub(super) struct Accessor<'a> {
    pub bytes: &'a [u8],
    pub stride: usize,
    pub count: usize,
    pub kind: u64,
    pub items: usize,
    pub normalized: bool,
}

impl Accessor<'_> {
    pub fn value(&self, index: usize, channel: usize) -> f32 {
        let size = match self.kind { 5120 | 5121 => 1, 5122 | 5123 => 2, _ => 4 };
        let start = index * self.stride + channel * size;
        let data = &self.bytes[start..start + size];
        match self.kind {
            5120 => (data[0] as i8 as f32 / if self.normalized { 127. } else { 1. }).max(if self.normalized { -1. } else { -128. }),
            5121 => data[0] as f32 / if self.normalized { 255. } else { 1. },
            5122 => (i16::from_le_bytes(data.try_into().unwrap()) as f32 / if self.normalized { 32767. } else { 1. }).max(if self.normalized { -1. } else { -32768. }),
            5123 => u16::from_le_bytes(data.try_into().unwrap()) as f32 / if self.normalized { 65535. } else { 1. },
            5125 => u32::from_le_bytes(data.try_into().unwrap()) as f32,
            _ => f32::from_le_bytes(data.try_into().unwrap()),
        }
    }
}

pub(super) fn accessor<'a>(json: &Value, bin: &'a [u8], index: &Value, vertex: bool) -> Result<Accessor<'a>> {
    let a = entry(entries(json, "accessors")?, index)?;
    let kind = a["componentType"].as_u64().ok_or_else(|| invalid("missing component type"))?;
    let size = match kind { 5120 | 5121 => 1, 5122 | 5123 => 2, 5125 | 5126 => 4, _ => return Err(invalid("invalid component type")) };
    let items = match a["type"].as_str() { Some("SCALAR") => 1, Some("VEC2") => 2, Some("VEC3") => 3, Some("VEC4") => 4, Some("MAT4") => 16, _ => return Err(invalid("invalid accessor type")) };
    let (bytes, stride) = view(json, bin, &a["bufferView"])?;
    let stride = if stride == 0 { size * items } else { stride };
    let start = offset(&a["byteOffset"])?;
    let count = number(&a["count"])?;
    let normalized = a["normalized"].as_bool().unwrap_or(false);
    if a.get("sparse").is_some() || count == 0 || count > 150_000 || start % size != 0
        || (vertex && (start % 4 != 0 || stride % 4 != 0))
        || stride < size * items || stride % size != 0 || (normalized && kind >= 5125) {
        return Err(invalid("invalid accessor layout"));
    }
    let length = (count - 1) * stride + size * items;
    let bytes = start.checked_add(length).and_then(|end| bytes.get(start..end)).ok_or_else(|| invalid("accessor out of range"))?;
    Ok(Accessor { bytes, stride, count, kind, items, normalized })
}

pub(super) fn check_document(json: &Value) -> Result<()> {
    if json["asset"]["version"] != "2.0" { return Err(invalid("expected glTF 2.0")); }
    if !entries(json, "cameras")?.is_empty() { return Err(err("E_MODEL_UNSUPPORTED", "cameras")); }
    let mut used = BTreeSet::new();
    for extension in entries(json, "extensionsUsed")? {
        let name = extension.as_str().ok_or_else(|| invalid("invalid extension name"))?;
        if !EXTENSIONS.contains(&name) || !used.insert(name) { return Err(err("E_MODEL_UNSUPPORTED", name)); }
    }
    for extension in entries(json, "extensionsRequired")? {
        if !extension.as_str().is_some_and(|name| used.contains(name)) {
            return Err(err("E_MODEL_UNSUPPORTED", "unknown required extension"));
        }
    }
    fn walk(value: &Value, used: &BTreeSet<&str>) -> Result<()> {
        match value {
            Value::Object(map) => {
                if map.contains_key("uri") { return Err(err("E_MODEL_EXTERNAL_DEPS", "use prep-3d for dependencies")); }
                if let Some(extensions) = map.get("extensions") {
                    let map = extensions.as_object().ok_or_else(|| invalid("invalid extensions object"))?;
                    if map.keys().any(|name| !used.contains(name.as_str())) {
                        return Err(err("E_MODEL_UNSUPPORTED", "undeclared extension"));
                    }
                }
                for (key, value) in map {
                    if key != "extras" { walk(value, used)?; }
                }
            }
            Value::Array(items) => for item in items { walk(item, used)?; },
            _ => (),
        }
        Ok(())
    }
    walk(json, &used)?;
    let nodes = entries(json, "nodes")?;
    let meshes = entries(json, "meshes")?;
    let skins = entries(json, "skins")?;
    let animations = entries(json, "animations")?;
    if nodes.len() > 128 || meshes.len() > 128 { return Err(err("E_MODEL_GRAPH", "node/mesh limit")); }
    if skins.len() > 4 { return Err(err("E_MODEL_GRAPH", "skin limit (>4)")); }
    if animations.len() > 16 { return Err(err("E_MODEL_GRAPH", "animation clip limit (>16)")); }
    let mut parents = vec![None; nodes.len()];
    for (index, node) in nodes.iter().enumerate() {
        for child in entries(node, "children")? {
            let child = number(child)?;
            let parent = parents.get_mut(child).ok_or_else(|| invalid("bad child index"))?;
            if parent.replace(index).is_some() { return Err(err("E_MODEL_GRAPH", "multiple parents")); }
        }
        if let Some(mesh) = node.get("mesh") { entry(meshes, mesh)?; }
        if let Some(skin) = node.get("skin") {
            entry(skins, skin)?;
            if node.get("mesh").is_none() { return Err(err("E_MODEL_GRAPH", "skin requires mesh")); }
        }
        for (key, size) in [("translation",3),("rotation",4),("scale",3),("matrix",16)] {
            if node.get(key).is_some() {
                let values = entries(node, key)?;
                if values.len() != size || values.iter().any(|v| !v.as_f64().is_some_and(|n| (n as f32).is_finite())) {
                    return Err(err("E_MODEL_GRAPH", "invalid transform"));
                }
                if key == "rotation" && (values.iter().map(|v| v.as_f64().unwrap().powi(2)).sum::<f64>() - 1.).abs() > 0.002 {
                    return Err(err("E_MODEL_GRAPH", "non-unit rotation"));
                }
                if key != "matrix" && node.get("matrix").is_some() { return Err(err("E_MODEL_GRAPH", "mixed transforms")); }
            }
        }
    }
    for index in 0..nodes.len() {
        let mut seen = HashSet::new();
        let mut current = Some(index);
        while let Some(id) = current {
            if !seen.insert(id) { return Err(err("E_MODEL_GRAPH", "node cycle")); }
            current = parents[id];
        }
    }
    let scenes = entries(json, "scenes")?;
    if scenes.is_empty() { return Err(err("E_MODEL_GRAPH", "missing scene")); }
    if let Some(scene) = json.get("scene") { entry(scenes, scene)?; }
    for scene in scenes {
        let mut seen = HashSet::new();
        for index in entries(scene, "nodes")? {
            let index = number(index)?;
            if parents.get(index) != Some(&None) || !seen.insert(index) { return Err(err("E_MODEL_GRAPH", "invalid scene root")); }
        }
    }
    for skin in skins {
        let joints = entries(skin, "joints")?;
        if joints.is_empty() || joints.len() > 64 { return Err(err("E_MODEL_GRAPH", "skin joint limit (1..=64)")); }
        for j in joints { entry(nodes, j)?; }
        if let Some(skel) = skin.get("skeleton") { entry(nodes, skel)?; }
    }
    for anim in animations {
        let samplers = entries(anim, "samplers")?;
        for sampler in samplers {
            let interp = sampler.get("interpolation").and_then(Value::as_str).unwrap_or("LINEAR");
            if !matches!(interp, "LINEAR" | "STEP") {
                return Err(err("E_MODEL_UNSUPPORTED", format!("delivery interpolation {interp}")));
            }
        }
        for ch in entries(anim, "channels")? {
            entry(samplers, &ch["sampler"])?;
            let target = ch.get("target").and_then(Value::as_object).ok_or_else(|| invalid("missing animation target"))?;
            if let Some(node) = target.get("node") { entry(nodes, node)?; }
            let path = target.get("path").and_then(Value::as_str).unwrap_or("");
            if !matches!(path, "translation" | "rotation" | "scale") {
                return Err(err("E_MODEL_UNSUPPORTED", format!("animation path {path}")));
            }
        }
    }
    Ok(())
}
