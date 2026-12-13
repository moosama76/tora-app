use super::*;
use crate::encode_baseline_png;
use image::{Rgba, RgbaImage};
use std::fs;
use std::sync::atomic::{AtomicUsize, Ordering};

static NEXT_DIR: AtomicUsize = AtomicUsize::new(0);

struct TempDir(std::path::PathBuf);
impl TempDir {
    fn new() -> Self {
        let p = std::env::temp_dir().join(format!(
            "tora-model3d-{}-{}",
            std::process::id(),
            NEXT_DIR.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&p).unwrap();
        Self(p)
    }
}
impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn make_two_part_obj_fixture(dir: &Path) -> std::path::PathBuf {
    let mut tex = RgbaImage::new(64, 64);
    for y in 0..64 {
        for x in 0..64 {
            tex.put_pixel(
                x,
                y,
                Rgba([
                    ((x * 4) % 256) as u8,
                    ((y * 4) % 256) as u8,
                    180,
                    255,
                ]),
            );
        }
    }
    fs::write(dir.join("palette.png"), encode_baseline_png(&tex).unwrap()).unwrap();
    fs::write(
        dir.join("kit.mtl"),
        "newmtl shared_mat\nKd 0.9 0.9 0.9\nNs 32\nmap_Kd palette.png\n",
    )
    .unwrap();
    let obj = "\
mtllib kit.mtl
v 0 0 0
v 1 0 0
v 1 1 0
v 0 1 0
v 3 0 0
v 4 0 0
v 4 2 0
v 3 2 0
vt 0 0
vt 1 0
vt 1 1
vt 0 1
vn 0 0 1
o crate_base
usemtl shared_mat
f 1/1/1 2/2/1 3/3/1 4/4/1
o tower_top
usemtl shared_mat
f 5/1/1 6/2/1 7/3/1 8/4/1
";
    let obj_path = dir.join("kit.obj");
    fs::write(&obj_path, obj).unwrap();
    obj_path
}

#[test]
fn prep_obj_preserves_named_parts_shared_material_and_quantizes_with_4byte_alignment() {
    let tmp = TempDir::new();
    make_two_part_obj_fixture(&tmp.0);

    let report = prep_model_bundle(&tmp.0, "kit.obj", &PrepModelOptions::default()).unwrap();
    assert_eq!(report.outputs.len(), 1);
    assert!(report.master.is_some());
    assert_eq!(report.dependencies.len(), 3); // kit.obj, kit.mtl, palette.png
    let out = &report.outputs[0];
    assert_eq!(out.sub_nodes, vec!["crate_base", "tower_top"]);
    assert_eq!(out.materials, 1);
    assert_eq!(out.textures, 1);
    assert_eq!(out.triangles, 4);

    // Inspect GLB binary directly to confirm 4-byte padded KHR_mesh_quantization strides
    let (json, bin) = glb::parse(&out.bytes).unwrap();
    assert!(
        json["extensionsRequired"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v == "KHR_mesh_quantization")
    );
    let views = json["bufferViews"].as_array().unwrap();
    for bv in views {
        assert_eq!(bv["byteOffset"].as_u64().unwrap() % 4, 0);
        if let Some(stride) = bv.get("byteStride").and_then(Value::as_u64) {
            assert_eq!(stride % 4, 0);
        }
    }
    // Check decoded bounds match exact world coordinates (x: 0..4, y: 0..2, z: 0..0)
    let facts = validate_embedded_glb(&out.bytes).unwrap();
    assert!((facts.bounds_min[0] - 0.0).abs() < 1e-3);
    assert!((facts.bounds_max[0] - 4.0).abs() < 1e-3);
    assert!((facts.bounds_min[1] - 0.0).abs() < 1e-3);
    assert!((facts.bounds_max[1] - 2.0).abs() < 1e-3);
    assert!(!bin.is_empty());

    // Determinism: running twice produces bit-identical bytes
    let report2 = prep_model_bundle(&tmp.0, "kit.obj", &PrepModelOptions::default()).unwrap();
    assert_eq!(report.outputs[0].bytes, report2.outputs[0].bytes);
}

#[test]
fn standalone_obj_with_mtllib_rejects_external_deps_cleanly() {
    let obj = b"mtllib missing.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";
    let err = optimize_model_bytes(obj, "model/obj", &OptimizeModelOptions::default()).unwrap_err();
    assert_eq!(err.code, "E_MODEL_EXTERNAL_DEPS");
}

#[test]
fn normal_map_stays_lossless_png_and_constant_orm_collapses() {
    let tmp = TempDir::new();
    // Build a 128x128 tilted normal map + constant roughness/metallic texture
    let normal_img = RgbaImage::from_fn(128, 128, |x, _| {
        if x < 64 {
            Rgba([190, 128, 220, 255])
        } else {
            Rgba([80, 140, 230, 255])
        }
    });
    let normal_png = encode_baseline_png(&normal_img).unwrap();
    let orm_png = encode_baseline_png(&RgbaImage::from_pixel(32, 32, Rgba([255, 128, 0, 255]))).unwrap();

    // Build a minimal GLB with both textures
    let mut bin = Vec::new();
    let pos: [f32; 9] = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    let uv: [f32; 6] = [0.0, 0.0, 1.0, 0.0, 0.0, 1.0];
    let idx: [u16; 3] = [0, 1, 2];
    for f in pos {
        bin.extend_from_slice(&f.to_le_bytes());
    }
    let uv_off = bin.len();
    for f in uv {
        bin.extend_from_slice(&f.to_le_bytes());
    }
    let idx_off = bin.len();
    for i in idx {
        bin.extend_from_slice(&i.to_le_bytes());
    }
    bin.resize(bin.len().next_multiple_of(4), 0);
    let norm_off = bin.len();
    bin.extend_from_slice(&normal_png);
    bin.resize(bin.len().next_multiple_of(4), 0);
    let orm_off = bin.len();
    bin.extend_from_slice(&orm_png);
    bin.resize(bin.len().next_multiple_of(4), 0);

    let gltf = serde_json::json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "panel", "mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2, "material": 0}]}],
        "materials": [{
            "name": "metal",
            "pbrMetallicRoughness": {"metallicRoughnessTexture": {"index": 1}},
            "normalTexture": {"index": 0}
        }],
        "textures": [{"source": 0}, {"source": 1}],
        "images": [
            {"bufferView": 3, "mimeType": "image/png"},
            {"bufferView": 4, "mimeType": "image/png"}
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]},
            {"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2"},
            {"bufferView": 2, "componentType": 5123, "count": 3, "type": "SCALAR"}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 36, "byteStride": 12},
            {"buffer": 0, "byteOffset": uv_off, "byteLength": 24, "byteStride": 8},
            {"buffer": 0, "byteOffset": idx_off, "byteLength": 6},
            {"buffer": 0, "byteOffset": norm_off, "byteLength": normal_png.len()},
            {"buffer": 0, "byteOffset": orm_off, "byteLength": orm_png.len()}
        ],
        "buffers": [{"byteLength": bin.len()}]
    });
    let raw_glb = glb::write(&gltf, &bin).unwrap();
    let opt = optimize_model_bytes(
        &raw_glb,
        "model/gltf-binary",
        &OptimizeModelOptions {
            mode: OptimizeMode::Auto,
            max_texture_side: Some(64),
            ..Default::default()
        },
    )
    .unwrap();
    // Constant ORM texture was collapsed into scalar factors -> only 1 texture (normal map) remains
    assert_eq!(opt.textures, 1);
    assert!(opt.operations.iter().any(|op| op == "collapse-constant-orm"));
    let (out_json, _) = glb::parse(&opt.bytes).unwrap();
    assert_eq!(out_json["images"][0]["mimeType"], "image/png");
    let _ = tmp;
}

#[test]
fn prep_downscales_large_gl_texture_for_master_and_delivery() {
    let tmp = TempDir::new();
    let texture = RgbaImage::from_fn(2048, 2048, |x, y| {
        Rgba([(x % 251) as u8, (y % 241) as u8, 160, 255])
    });
    let texture_png = encode_baseline_png(&texture).unwrap();
    let mut bin = Vec::new();
    for value in [0.0f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0] {
        bin.extend_from_slice(&value.to_le_bytes());
    }
    let uv_offset = bin.len();
    for value in [0.0f32, 0.0, 1.0, 0.0, 0.0, 1.0] {
        bin.extend_from_slice(&value.to_le_bytes());
    }
    let index_offset = bin.len();
    for value in [0u16, 1, 2] {
        bin.extend_from_slice(&value.to_le_bytes());
    }
    bin.resize(bin.len().next_multiple_of(4), 0);
    let texture_offset = bin.len();
    bin.extend_from_slice(&texture_png);
    let gltf = serde_json::json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "panel", "mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
        "textures": [{"source": 0}],
        "images": [{"bufferView": 3, "mimeType": "image/png"}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0,0,0], "max": [1,1,0]},
            {"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC2"},
            {"bufferView": 2, "componentType": 5123, "count": 3, "type": "SCALAR"}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 36, "byteStride": 12},
            {"buffer": 0, "byteOffset": uv_offset, "byteLength": 24, "byteStride": 8},
            {"buffer": 0, "byteOffset": index_offset, "byteLength": 6},
            {"buffer": 0, "byteOffset": texture_offset, "byteLength": texture_png.len()}
        ],
        "buffers": [{"byteLength": bin.len()}]
    });
    fs::write(tmp.0.join("large.glb"), glb::write(&gltf, &bin).unwrap()).unwrap();
    let report = prep_model_bundle(
        &tmp.0,
        "large.glb",
        &PrepModelOptions {
            emit_lossless_master: Some(true),
            max_texture_side: Some(256),
            preserve_resolution: false,
            ..Default::default()
        },
    )
    .unwrap();
    let dimensions = |bytes: &[u8]| {
        let (json, bin) = glb::parse(bytes).unwrap();
        let view = &json["bufferViews"][json["images"][0]["bufferView"].as_u64().unwrap() as usize];
        let offset = view["byteOffset"].as_u64().unwrap_or(0) as usize;
        let length = view["byteLength"].as_u64().unwrap() as usize;
        let png = &bin[offset..offset + length];
        assert_eq!(&png[..8], b"\x89PNG\r\n\x1a\n");
        (
            u32::from_be_bytes(png[16..20].try_into().unwrap()),
            u32::from_be_bytes(png[20..24].try_into().unwrap()),
        )
    };
    let master_dimensions = dimensions(&report.master.unwrap().bytes);
    let delivery_dimensions = dimensions(&report.outputs[0].bytes);
    assert!(master_dimensions.0 <= 1024 && master_dimensions.1 <= 1024);
    assert!(delivery_dimensions.0 <= 256 && delivery_dimensions.1 <= 256);
    assert!(master_dimensions.0 > delivery_dimensions.0);
    let preserve_resolution = prep_model_bundle(
        &tmp.0,
        "large.glb",
        &PrepModelOptions {
            emit_lossless_master: Some(true),
            max_texture_side: Some(256),
            preserve_resolution: true,
            ..Default::default()
        },
    );
    assert_eq!(preserve_resolution.unwrap_err().code, "E_MODEL_TEXTURE");
}

#[test]
fn qem_simplifier_reduces_subdivided_grid_deterministically_and_preserves_bounds() {
    let grid = 12usize;
    let mut pos_bytes = Vec::new();
    let mut uv_bytes = Vec::new();
    let mut idx_bytes = Vec::new();
    for iz in 0..=grid {
        for ix in 0..=grid {
            let u = ix as f32 / grid as f32;
            let v = iz as f32 / grid as f32;
            let x = (u - 0.5) * 2.0;
            let z = (v - 0.5) * 2.0;
            let y = (0.45 * (1.0 - (x * x + z * z) * 0.35)).max(0.0);
            for val in [x, y, z] {
                pos_bytes.extend_from_slice(&val.to_le_bytes());
            }
            for val in [u, v] {
                uv_bytes.extend_from_slice(&val.to_le_bytes());
            }
        }
    }
    for iz in 0..grid {
        for ix in 0..grid {
            let a = (iz * (grid + 1) + ix) as u16;
            let b = a + 1;
            let c = a + (grid + 1) as u16;
            let d = c + 1;
            for idx in [a, c, b, b, c, d] {
                idx_bytes.extend_from_slice(&idx.to_le_bytes());
            }
        }
    }
    let mut bin = Vec::new();
    bin.extend_from_slice(&pos_bytes);
    let uv_off = bin.len();
    bin.extend_from_slice(&uv_bytes);
    let idx_off = bin.len();
    bin.extend_from_slice(&idx_bytes);
    let vc = (grid + 1) * (grid + 1);
    let ic = grid * grid * 6;
    let gltf = serde_json::json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "dome", "mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2}]}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": vc, "type": "VEC3", "min": [-1.0, 0.0, -1.0], "max": [1.0, 0.45, 1.0]},
            {"bufferView": 1, "componentType": 5126, "count": vc, "type": "VEC2"},
            {"bufferView": 2, "componentType": 5123, "count": ic, "type": "SCALAR"}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": pos_bytes.len(), "byteStride": 12},
            {"buffer": 0, "byteOffset": uv_off, "byteLength": uv_bytes.len(), "byteStride": 8},
            {"buffer": 0, "byteOffset": idx_off, "byteLength": idx_bytes.len()}
        ],
        "buffers": [{"byteLength": bin.len()}]
    });
    let raw = glb::write(&gltf, &bin).unwrap();
    let opts = OptimizeModelOptions {
        mode: OptimizeMode::Auto,
        target_triangles: Some(80),
        ..Default::default()
    };
    let a = optimize_model_bytes(&raw, "model/gltf-binary", &opts).unwrap();
    let b = optimize_model_bytes(&raw, "model/gltf-binary", &opts).unwrap();
    assert_eq!(a.bytes, b.bytes, "QEM simplification must be byte-deterministic");
    assert_eq!(a.original_triangles, 288);
    assert!(a.triangles <= 96 && a.triangles >= 40, "tris={}", a.triangles);
    assert!((a.bounds_min[0] + 1.0).abs() < 0.02);
    assert!((a.bounds_max[0] - 1.0).abs() < 0.02);
    validate_embedded_glb(&a.bytes).unwrap();
}

#[test]
fn skinned_animated_glb_prunes_collinear_keyframes_resamples_cubicspline_and_validates() {
    let positions: [f32; 9] = [0.0, 0.0, 0.0, 0.5, 0.0, 0.0, 0.25, 1.5, 0.0];
    let joints: [u8; 12] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
    let weights: [f32; 12] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];
    let indices: [u16; 3] = [0, 1, 2];
    let ibm: [f32; 32] = [
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
        1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 1.0,
    ];
    let t_lin: [f32; 5] = [0.0, 0.25, 0.5, 0.75, 1.0];
    let v_lin: [f32; 15] = [
        0.0, 1.0, 0.0, 0.0, 1.25, 0.0, 0.0, 1.5, 0.0, 0.0, 1.75, 0.0, 0.0, 2.0, 0.0,
    ];
    // 2 keyframes CUBICSPLINE (6 vec3 values: in_tan, val, out_tan per keyframe)
    let t_cub: [f32; 2] = [0.0, 1.0];
    let v_cub: [f32; 18] = [
        0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 0.0, 0.2, 0.0,
        0.0, 0.2, 0.0, 1.0, 1.4, 1.0, 0.0, 0.0, 0.0,
    ];

    let mut bin = Vec::new();
    let mut push = |bytes: &[u8]| -> (usize, usize) {
        let pad = (4 - (bin.len() % 4)) % 4;
        bin.resize(bin.len() + pad, 0);
        let off = bin.len();
        bin.extend_from_slice(bytes);
        (off, bytes.len())
    };
    let f32_bytes = |s: &[f32]| s.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>();
    let u16_bytes = |s: &[u16]| s.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>();
    let (o_pos, l_pos) = push(&f32_bytes(&positions));
    let (o_jnt, l_jnt) = push(&joints);
    let (o_wgt, l_wgt) = push(&f32_bytes(&weights));
    let (o_idx, l_idx) = push(&u16_bytes(&indices));
    let (o_ibm, l_ibm) = push(&f32_bytes(&ibm));
    let (o_tl, l_tl) = push(&f32_bytes(&t_lin));
    let (o_vl, l_vl) = push(&f32_bytes(&v_lin));
    let (o_tc, l_tc) = push(&f32_bytes(&t_cub));
    let (o_vc, l_vc) = push(&f32_bytes(&v_cub));

    let gltf = serde_json::json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0, 1]}],
        "nodes": [
            {"name": "arm", "mesh": 0, "skin": 0},
            {"name": "root_bone", "children": [2]},
            {"name": "tip_bone", "translation": [0.0, 1.0, 0.0]}
        ],
        "skins": [{"joints": [1, 2], "skeleton": 1, "inverseBindMatrices": 4}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "JOINTS_0": 1, "WEIGHTS_0": 2}, "indices": 3}]}],
        "animations": [
            {"name": "wave", "samplers": [{"input": 5, "output": 6, "interpolation": "LINEAR"}], "channels": [{"sampler": 0, "target": {"node": 2, "path": "translation"}}]},
            {"name": "flex", "samplers": [{"input": 7, "output": 8, "interpolation": "CUBICSPLINE"}], "channels": [{"sampler": 0, "target": {"node": 2, "path": "scale"}}]}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": o_pos, "byteLength": l_pos, "byteStride": 12},
            {"buffer": 0, "byteOffset": o_jnt, "byteLength": l_jnt, "byteStride": 4},
            {"buffer": 0, "byteOffset": o_wgt, "byteLength": l_wgt, "byteStride": 16},
            {"buffer": 0, "byteOffset": o_idx, "byteLength": l_idx},
            {"buffer": 0, "byteOffset": o_ibm, "byteLength": l_ibm},
            {"buffer": 0, "byteOffset": o_tl, "byteLength": l_tl},
            {"buffer": 0, "byteOffset": o_vl, "byteLength": l_vl},
            {"buffer": 0, "byteOffset": o_tc, "byteLength": l_tc},
            {"buffer": 0, "byteOffset": o_vc, "byteLength": l_vc}
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3", "min": [0.0, 0.0, 0.0], "max": [0.5, 1.5, 0.0]},
            {"bufferView": 1, "componentType": 5121, "count": 3, "type": "VEC4"},
            {"bufferView": 2, "componentType": 5126, "count": 3, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5123, "count": 3, "type": "SCALAR"},
            {"bufferView": 4, "componentType": 5126, "count": 2, "type": "MAT4"},
            {"bufferView": 5, "componentType": 5126, "count": 5, "type": "SCALAR", "min": [0.0], "max": [1.0]},
            {"bufferView": 6, "componentType": 5126, "count": 5, "type": "VEC3"},
            {"bufferView": 7, "componentType": 5126, "count": 2, "type": "SCALAR", "min": [0.0], "max": [1.0]},
            {"bufferView": 8, "componentType": 5126, "count": 6, "type": "VEC3"}
        ],
        "buffers": [{"byteLength": bin.len()}]
    });
    let raw = glb::write(&gltf, &bin).unwrap();
    // Raw GLB with CUBICSPLINE is rejected by strict delivery validator before optimization
    assert!(validate_embedded_glb(&raw).is_err());

    let opt = optimize_model_bytes(&raw, "model/gltf-binary", &OptimizeModelOptions::default()).unwrap();
    assert_eq!(opt.animations, vec!["wave", "flex"]);
    assert!(opt.operations.iter().any(|op| op.starts_with("anim:prune-keyframes:")));
    let facts = validate_embedded_glb(&opt.bytes).unwrap();
    assert_eq!(facts.skin_count, 1);
    assert_eq!(facts.joint_count, 2);
    assert_eq!(facts.animations, vec!["wave", "flex"]);
    let (out_json, _) = glb::parse(&opt.bytes).unwrap();
    // Skinned POSITION stays f32 (5126) per glTF 2.0 §3.7.3.1
    let pos_acc_idx = out_json["meshes"][0]["primitives"][0]["attributes"]["POSITION"].as_u64().unwrap() as usize;
    assert_eq!(out_json["accessors"][pos_acc_idx]["componentType"], 5126);
    // Collinear wave clip pruned from 5 keyframes -> 2
    let wave_in = out_json["animations"][0]["samplers"][0]["input"].as_u64().unwrap() as usize;
    assert_eq!(out_json["accessors"][wave_in]["count"], 2);
    // Resampled flex clip uses LINEAR
    assert_eq!(out_json["animations"][1]["samplers"][0]["interpolation"], "LINEAR");
}

#[test]
fn three_pbr_maps_fit_the_master_budget_without_dropping_material_channels() {
    let tmp = TempDir::new();
    let path = make_two_part_obj_fixture(&tmp.0);
    let mut model = obj::import_obj(
        &fs::read(path).unwrap(),
        Some(&tmp.0),
        None,
        &mut BTreeMap::new(),
    )
    .unwrap();
    let mut pixels = RgbaImage::from_pixel(1024, 1024, Rgba([15, 105, 204, 255]));
    pixels.put_pixel(3, 3, Rgba([215, 111, 115, 255]));
    let image = ImageData {
        mime: "image/png".into(),
        bytes: encode_baseline_png(&pixels).unwrap(),
    };
    model.images = vec![image; 3];
    model.materials[0].normal_texture = Some((TextureRef::identity(1), 1.0));
    model.materials[0].metallic_roughness_texture = Some(TextureRef::identity(2));
    let mut options = OptimizeModelOptions {
        mode: OptimizeMode::Lossless,
        ..Default::default()
    };
    let result = optimize::optimize_scene_model_with_cap(
        model.clone(),
        &options,
        MODEL_MAX_SOURCE_BYTES as usize,
    )
    .unwrap();
    assert_eq!(result.textures, 3);
    assert_eq!(result.decoded_texture_bytes, 3 * 836 * 836 * 4);
    assert!(result.decoded_texture_bytes <= MODEL_MAX_DECODED_TEXTURE_BYTES);
    options.preserve_resolution = true;
    let preserved =
        optimize::optimize_scene_model_with_cap(model, &options, MODEL_MAX_SOURCE_BYTES as usize);
    assert_eq!(preserved.unwrap_err().code, "E_MODEL_TEXTURE");
}
