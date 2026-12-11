use crate::CommandOutput;
use asset_pipeline::{
    OptimizeOptions, PrepOptions, Request, inspect,
    font::WOFF2_DELIVERY_MAX_BYTES,
    model3d::{
        MODEL_MAX_SOURCE_BYTES, OptimizeModelOptions, PrepModelOptions, optimize_model_bytes,
        prep_model_bundle, validate_glb_with_limit,
    },
    optimize_image_bytes, prep_image_bytes, read_source, read_source_with_limit, validate_embedded_woff2,
};
use std::fs;
use std::path::{Component, Path, PathBuf};

fn safe_relative_output(root: &Path, rel: &str) -> Result<PathBuf, String> {
    if rel.is_empty()
        || rel.contains(['\\', ':', '%', '\0'])
        || Path::new(rel)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(format!("E_ASSET_PATH: {rel}"));
    }
    let root = root
        .canonicalize()
        .map_err(|e| format!("E_ASSET_ROOT: {e}"))?;
    let mut current = root.clone();
    for part in Path::new(rel).components() {
        current.push(part);
        if let Ok(meta) = fs::symlink_metadata(&current)
            && meta.file_type().is_symlink()
        {
            return Err("E_ASSET_PATH: symlinks forbidden".into());
        }
    }
    if !current.starts_with(&root) {
        return Err(format!("E_ASSET_PATH: {rel}"));
    }
    Ok(current)
}

pub fn dispatch(arguments: &[String]) -> Result<CommandOutput, String> {
    match arguments.get(1).map(String::as_str) {
        Some("inspect") => dispatch_inspect(arguments),
        Some("optimize") => dispatch_optimize(arguments),
        Some("prep") => dispatch_prep(arguments),
        Some("inspect-3d") => dispatch_inspect_3d(arguments),
        Some("optimize-3d") => dispatch_optimize_3d(arguments),
        Some("prep-3d") => dispatch_prep_3d(arguments),
        Some("inspect-font") => dispatch_inspect_font(arguments),
        _ => Err(
            "Usage: playable assets inspect <directory> <relative-image-path>...\n       playable assets optimize <directory> <input-rel> <output-rel> <options-json>\n       playable assets prep <directory> <input-rel> <output-dir-rel> <options-json>\n       playable assets inspect-3d <directory> <input-rel>\n       playable assets optimize-3d <directory> <input-rel> <output-rel> <options-json>\n       playable assets prep-3d <directory> <input-rel> <output-dir-rel> <options-json>\n       playable assets inspect-font <file>"
                .into(),
        ),
    }
}

fn dispatch_inspect(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() < 4 {
        return Err("Usage: playable assets inspect <directory> <relative-image-path>...".into());
    }
    let root = Path::new(&arguments[2]);
    let requests: Vec<Request> = arguments[3..]
        .iter()
        .enumerate()
        .map(|(index, rel)| Request {
            id: format!("asset-{index}"),
            path: rel.clone(),
            crop: None,
            size: None,
            allow_deform: false,
            pivot: [0.5, 0.5],
        })
        .collect();
    let info = inspect(root, &requests).map_err(|e| e.to_string())?;
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string_pretty(&info).map_err(|e| e.to_string())?
    )))
}

fn dispatch_optimize(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() != 6 {
        return Err(
            "Usage: playable assets optimize <directory> <input-rel> <output-rel> <options-json>"
                .into(),
        );
    }
    let root = Path::new(&arguments[2]);
    let options: OptimizeOptions =
        serde_json::from_str(&arguments[5]).map_err(|e| format!("E_ASSET_REQUEST: {e}"))?;
    let bytes = read_source(root, &arguments[3]).map_err(|e| e.to_string())?;
    let output_path = safe_relative_output(root, &arguments[4])?;
    let optimized = optimize_image_bytes(&bytes, &options).map_err(|e| e.to_string())?;
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    }
    fs::write(&output_path, &optimized.bytes).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string(&optimized).map_err(|e| e.to_string())?
    )))
}

fn dispatch_prep(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() != 6 {
        return Err(
            "Usage: playable assets prep <directory> <input-rel> <output-dir-rel> <options-json>"
                .into(),
        );
    }
    let root = Path::new(&arguments[2]);
    let options: PrepOptions =
        serde_json::from_str(&arguments[5]).map_err(|e| format!("E_ASSET_REQUEST: {e}"))?;
    let bytes = read_source(root, &arguments[3]).map_err(|e| e.to_string())?;
    let out_dir = safe_relative_output(root, &arguments[4])?;
    let report = prep_image_bytes(&bytes, &options).map_err(|e| e.to_string())?;
    fs::create_dir_all(&out_dir).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    for item in &report.outputs {
        let target = safe_relative_output(&out_dir, &item.file)?;
        fs::write(&target, &item.bytes).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    }
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string(&report).map_err(|e| e.to_string())?
    )))
}

fn dispatch_inspect_font(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() != 3 {
        return Err("Usage: playable assets inspect-font <file>".into());
    }
    let path = Path::new(&arguments[2]);
    let root = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| "E_ASSET_PATH: expected a font file".to_owned())?;
    let bytes = read_source_with_limit(root, name, WOFF2_DELIVERY_MAX_BYTES as u64)
        .map_err(|e| e.to_string())?;
    let facts = validate_embedded_woff2(&bytes).map_err(|e| e.to_string())?;
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string(&facts).map_err(|e| e.to_string())?
    )))
}

fn model_mime_for_rel(rel: &str, bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.len() >= 12 && &bytes[..4] == b"glTF" {
        return Ok("model/gltf-binary");
    }
    let lower = rel.to_ascii_lowercase();
    if lower.ends_with(".glb") {
        Ok("model/gltf-binary")
    } else if lower.ends_with(".gltf") {
        Ok("model/gltf+json")
    } else if lower.ends_with(".obj") {
        Ok("model/obj")
    } else {
        Err("E_NATIVE_ASSET_MIME: expected .glb, .gltf, or .obj".into())
    }
}

fn dispatch_inspect_3d(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() != 4 {
        return Err("Usage: playable assets inspect-3d <directory> <input-rel>".into());
    }
    let root = Path::new(&arguments[2]);
    let bytes = read_source_with_limit(root, &arguments[3], MODEL_MAX_SOURCE_BYTES)
        .map_err(|e| e.to_string())?;
    let facts =
        validate_glb_with_limit(&bytes, MODEL_MAX_SOURCE_BYTES as usize).map_err(|e| e.to_string())?;
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string(&facts).map_err(|e| e.to_string())?
    )))
}

fn dispatch_optimize_3d(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() != 6 {
        return Err(
            "Usage: playable assets optimize-3d <directory> <input-rel> <output-rel> <options-json>"
                .into(),
        );
    }
    let root = Path::new(&arguments[2]);
    let options: OptimizeModelOptions =
        serde_json::from_str(&arguments[5]).map_err(|e| format!("E_ASSET_REQUEST: {e}"))?;
    let bytes = read_source_with_limit(root, &arguments[3], MODEL_MAX_SOURCE_BYTES)
        .map_err(|e| e.to_string())?;
    let mime = model_mime_for_rel(&arguments[3], &bytes)?;
    let output_path = safe_relative_output(root, &arguments[4])?;
    let optimized = optimize_model_bytes(&bytes, mime, &options).map_err(|e| e.to_string())?;
    if let Some(parent) = output_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    }
    fs::write(&output_path, &optimized.bytes).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string(&optimized).map_err(|e| e.to_string())?
    )))
}

fn dispatch_prep_3d(arguments: &[String]) -> Result<CommandOutput, String> {
    if arguments.len() != 6 {
        return Err(
            "Usage: playable assets prep-3d <directory> <input-rel> <output-dir-rel> <options-json>"
                .into(),
        );
    }
    let root = Path::new(&arguments[2]);
    let options: PrepModelOptions =
        serde_json::from_str(&arguments[5]).map_err(|e| format!("E_ASSET_REQUEST: {e}"))?;
    let out_dir = safe_relative_output(root, &arguments[4])?;
    let report = prep_model_bundle(root, &arguments[3], &options).map_err(|e| e.to_string())?;
    fs::create_dir_all(&out_dir).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    if let Some(master) = &report.master {
        let target = safe_relative_output(&out_dir, &master.file)?;
        fs::write(&target, &master.bytes).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    }
    for item in &report.outputs {
        let target = safe_relative_output(&out_dir, &item.file)?;
        fs::write(&target, &item.bytes).map_err(|e| format!("E_ASSET_WRITE: {e}"))?;
    }
    Ok(CommandOutput::success(format!(
        "{}\n",
        serde_json::to_string(&report).map_err(|e| e.to_string())?
    )))
}

#[cfg(test)]
mod tests {
    use crate::dispatch;
    use std::fs;
    use std::path::Path;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn inspect_decodes_valid_native_png_fixture() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/native/ding-dang-assets");
        let output = dispatch(&args(&["assets", "inspect", dir.to_str().unwrap(), "cat_0.png"])).unwrap();
        assert_eq!(output.exit_code, 0);
        let info: serde_json::Value = serde_json::from_str(&output.stdout).unwrap();
        assert_eq!(info.as_array().unwrap().len(), 1);
        assert_eq!(info[0]["source_mime"], "image/png");
    }

    #[test]
    fn optimize_and_prep_subcommands_produce_verified_outputs_and_block_traversal() {
        let tmp = std::env::temp_dir().join(format!("playable-cli-assets-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/native/ding-dang-assets/cat_0.png");
        fs::copy(&fixture, tmp.join("cat_0.png")).unwrap();

        let opt = dispatch(&args(&[
            "assets",
            "optimize",
            tmp.to_str().unwrap(),
            "cat_0.png",
            "cat_opt.png",
            r#"{"mode":"auto","preserveResolution":false}"#,
        ]))
        .unwrap();
        assert_eq!(opt.exit_code, 0);
        let opt_json: serde_json::Value = serde_json::from_str(&opt.stdout).unwrap();
        assert!(tmp.join("cat_opt.png").is_file());
        assert!(opt_json["width"].as_u64().unwrap() > 0);

        let prep = dispatch(&args(&[
            "assets",
            "prep",
            tmp.to_str().unwrap(),
            "cat_0.png",
            "out",
            r#"{"outputPrefix":"cat","trim":true,"paddingPx":1,"maxSide":64}"#,
        ]))
        .unwrap();
        assert_eq!(prep.exit_code, 0);
        let prep_json: serde_json::Value = serde_json::from_str(&prep.stdout).unwrap();
        assert_eq!(prep_json["outputs"].as_array().unwrap().len(), 1);
        assert!(tmp.join("out/cat.png").is_file());
        assert!(prep_json["outputs"][0]["width"].as_u64().unwrap() <= 64);

        let err = dispatch(&args(&[
            "assets",
            "prep",
            tmp.to_str().unwrap(),
            "cat_0.png",
            "../escape",
            "{}",
        ]))
        .err()
        .unwrap();
        assert!(err.contains("E_ASSET_PATH"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn inspect_font_reports_bounded_woff2_facts() {
        let tmp = std::env::temp_dir().join(format!("playable-cli-font-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let path = tmp.join("brand.woff2");
        let mut font = vec![0u8; 52];
        font[..4].copy_from_slice(b"wOF2");
        font[4..8].copy_from_slice(&0x0001_0000u32.to_be_bytes());
        font[8..12].copy_from_slice(&52u32.to_be_bytes());
        font[12..14].copy_from_slice(&1u16.to_be_bytes());
        font[16..20].copy_from_slice(&44u32.to_be_bytes());
        font[20..24].copy_from_slice(&2u32.to_be_bytes());
        font[48] = 1;
        font[49] = 16;
        font[50] = 1;
        fs::write(&path, &font).unwrap();
        let output = dispatch(&args(&["assets", "inspect-font", path.to_str().unwrap()])).unwrap();
        let facts: serde_json::Value = serde_json::from_str(&output.stdout).unwrap();
        assert_eq!(facts["numTables"], 1);
        assert_eq!(facts["sfntBytes"], 44);
        fs::write(&path, &font[..47]).unwrap();
        assert!(dispatch(&args(&["assets", "inspect-font", path.to_str().unwrap()])).is_err());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn model3d_cli_prep_optimize_and_inspect_roundtrip_and_block_traversal() {
        let tmp = std::env::temp_dir().join(format!("playable-cli-model3d-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let fixture =
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/native/ding-dang-assets/cat_0.png");
        fs::copy(&fixture, tmp.join("albedo.png")).unwrap();
        fs::write(
            tmp.join("kit.mtl"),
            "newmtl shared_mat\nKd 1.0 1.0 1.0\nmap_Kd albedo.png\n",
        )
        .unwrap();
        fs::write(
            tmp.join("kit.obj"),
            "mtllib kit.mtl\n\
             usemtl shared_mat\n\
             o turret_base\n\
             v 0 0 0\nv 1 0 0\nv 1 0 1\nv 0 0 1\n\
             vt 0 0\nvt 1 0\nvt 1 1\nvt 0 1\n\
             vn 0 1 0\n\
             f 1/1/1 2/2/1 3/3/1\nf 1/1/1 3/3/1 4/4/1\n\
             o turret_barrel\n\
             v 0 1 0\nv 0.5 1 0\nv 0.5 1 2\nv 0 1 2\n\
             f 5/1/1 6/2/1 7/3/1\nf 5/1/1 7/3/1 8/4/1\n",
        )
        .unwrap();

        let prep = dispatch(&args(&[
            "assets",
            "prep-3d",
            tmp.to_str().unwrap(),
            "kit.obj",
            "out",
            r#"{"outputPrefix":"turret","emitLosslessMaster":true,"maxTextureSide":128}"#,
        ]))
        .unwrap();
        assert_eq!(prep.exit_code, 0);
        let prep_json: serde_json::Value = serde_json::from_str(&prep.stdout).unwrap();
        assert!(tmp.join("out/turret.glb").is_file());
        assert!(tmp.join("out/turret.master.glb").is_file());
        let sub_nodes: Vec<&str> = prep_json["outputs"][0]["subNodes"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|v| v.as_str())
            .collect();
        assert!(sub_nodes.contains(&"turret_base"));
        assert!(sub_nodes.contains(&"turret_barrel"));
        assert!(prep_json["dependencies"].as_array().unwrap().len() >= 2);

        let inspected = dispatch(&args(&[
            "assets",
            "inspect-3d",
            tmp.to_str().unwrap(),
            "out/turret.glb",
        ]))
        .unwrap();
        assert_eq!(inspected.exit_code, 0);
        let facts: serde_json::Value = serde_json::from_str(&inspected.stdout).unwrap();
        assert_eq!(facts["triangles"].as_u64().unwrap(), 4);
        assert_eq!(facts["textureCount"].as_u64().unwrap(), 1);

        let opt = dispatch(&args(&[
            "assets",
            "optimize-3d",
            tmp.to_str().unwrap(),
            "out/turret.master.glb",
            "out/turret_small.glb",
            r#"{"mode":"auto","maxTextureSide":64,"preserveNamedNodes":true}"#,
        ]))
        .unwrap();
        assert_eq!(opt.exit_code, 0);
        assert!(tmp.join("out/turret_small.glb").is_file());

        let err = dispatch(&args(&[
            "assets",
            "prep-3d",
            tmp.to_str().unwrap(),
            "kit.obj",
            "../escape",
            "{}",
        ]))
        .err()
        .unwrap();
        assert!(err.contains("E_ASSET_PATH"));

        let _ = fs::remove_dir_all(&tmp);
    }
}
