//! Offline Tora Native Creative Project v2.1 schema tooling & strict bounded JSON parser.
#![forbid(unsafe_code)]
use serde::de::{self, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::{fmt, sync::OnceLock};
type ParsedCubePath<'a> = (
    &'a str,
    (i64, i64),
    (i64, i64),
    std::collections::BTreeSet<(i64, i64)>,
);
#[path = "generated-v21.rs"]
pub mod generated_v21;
pub const NATIVE_SCHEMA_JSON: &str =
    include_str!("../../../packages/creative-project/project-v21.schema.json");
#[derive(Debug, Clone)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
}
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}
impl std::error::Error for Error {}
fn fail(code: &'static str, message: impl Into<String>) -> Error {
    Error {
        code,
        message: message.into(),
    }
}
// A custom value visitor rejects duplicates before serde_json can discard them.
struct StrictValue(Value);
impl<'de> Deserialize<'de> for StrictValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct StrictVisitor;
        impl<'de> Visitor<'de> for StrictVisitor {
            type Value = StrictValue;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("finite JSON without duplicate keys")
            }
            fn visit_bool<E: de::Error>(self, v: bool) -> Result<StrictValue, E> {
                Ok(StrictValue(v.into()))
            }
            fn visit_i64<E: de::Error>(self, v: i64) -> Result<StrictValue, E> {
                if v.unsigned_abs() > 9_007_199_254_740_991 {
                    return Err(E::custom("E_V2_VALUE"));
                }

                Ok(StrictValue(v.into()))
            }
            fn visit_u64<E: de::Error>(self, v: u64) -> Result<StrictValue, E> {
                if v > 9_007_199_254_740_991 {
                    return Err(E::custom("E_V2_VALUE"));
                }
                Ok(StrictValue(v.into()))
            }
            fn visit_f64<E: de::Error>(self, v: f64) -> Result<StrictValue, E> {
                // JSON Schema integers are mathematical integers, including 1.0 and 1e0.
                if !v.is_finite() || v.abs() > 9_007_199_254_740_991.0 {
                    return Err(E::custom("E_V2_VALUE"));
                }
                let value = if v.fract() == 0.0 && v.abs() <= 9_007_199_254_740_991.0 {
                    Value::from(v as i64)
                } else {
                    Value::Number(
                        serde_json::Number::from_f64(v)
                            .ok_or_else(|| E::custom("Non-finite number"))?,
                    )
                };
                Ok(StrictValue(value))
            }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<StrictValue, E> {
                Ok(StrictValue(v.into()))
            }
            fn visit_string<E: de::Error>(self, v: String) -> Result<StrictValue, E> {
                Ok(StrictValue(v.into()))
            }
            fn visit_unit<E: de::Error>(self) -> Result<StrictValue, E> {
                Err(E::custom("E_V2_VALUE"))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<StrictValue, A::Error> {
                let mut values = Vec::new();
                while let Some(StrictValue(value)) = seq.next_element()? {
                    values.push(value);
                }
                Ok(StrictValue(values.into()))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<StrictValue, A::Error> {
                let mut values = Map::new();
                while let Some(key) = map.next_key::<String>()? {
                    if values.contains_key(&key) {
                        return Err(de::Error::custom(format!("E_V2_DUPLICATE_KEY: {key}")));
                    }
                    let StrictValue(value) = map.next_value()?;
                    values.insert(key, value);
                }
                Ok(StrictValue(values.into()))
            }
        }
        deserializer.deserialize_any(StrictVisitor)
    }
}

fn limits(value: &Value, depth: usize, nodes: &mut usize, max_nodes: usize) -> Result<(), Error> {
    *nodes += 1;
    if depth > 64 || *nodes > max_nodes {
        return Err(fail("E_V2_LIMIT", "Tree budget"));
    }
    match value {
        Value::Array(a) => {
            for v in a {
                limits(v, depth + 1, nodes, max_nodes)?;
            }
        }
        Value::Object(m) => {
            for v in m.values() {
                limits(v, depth + 1, nodes, max_nodes)?;
            }
        }
        _ => (),
    }
    Ok(())
}
// Strict JSON visitor allowing JSON null (used by rule packs), rejecting duplicate keys & non-finite numbers.
struct NullableStrictValue(Value);
impl<'de> Deserialize<'de> for NullableStrictValue {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct StrictVisitor;
        impl<'de> Visitor<'de> for StrictVisitor {
            type Value = NullableStrictValue;
            fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str("finite JSON without duplicate keys")
            }
            fn visit_bool<E: de::Error>(self, v: bool) -> Result<NullableStrictValue, E> {
                Ok(NullableStrictValue(v.into()))
            }
            fn visit_i64<E: de::Error>(self, v: i64) -> Result<NullableStrictValue, E> {
                Ok(NullableStrictValue(v.into()))
            }
            fn visit_u64<E: de::Error>(self, v: u64) -> Result<NullableStrictValue, E> {
                Ok(NullableStrictValue(v.into()))
            }
            fn visit_f64<E: de::Error>(self, v: f64) -> Result<NullableStrictValue, E> {
                let value = if v.fract() == 0.0 && v.abs() <= 9_007_199_254_740_991.0 {
                    Value::from(v as i64)
                } else {
                    Value::Number(
                        serde_json::Number::from_f64(v)
                            .ok_or_else(|| E::custom("Non-finite number"))?,
                    )
                };
                Ok(NullableStrictValue(value))
            }
            fn visit_str<E: de::Error>(self, v: &str) -> Result<NullableStrictValue, E> {
                Ok(NullableStrictValue(v.into()))
            }
            fn visit_string<E: de::Error>(self, v: String) -> Result<NullableStrictValue, E> {
                Ok(NullableStrictValue(v.into()))
            }
            fn visit_unit<E: de::Error>(self) -> Result<NullableStrictValue, E> {
                Ok(NullableStrictValue(Value::Null))
            }
            fn visit_seq<A: SeqAccess<'de>>(
                self,
                mut seq: A,
            ) -> Result<NullableStrictValue, A::Error> {
                let mut values = Vec::new();
                while let Some(NullableStrictValue(value)) = seq.next_element()? {
                    values.push(value);
                }
                Ok(NullableStrictValue(values.into()))
            }
            fn visit_map<A: MapAccess<'de>>(
                self,
                mut map: A,
            ) -> Result<NullableStrictValue, A::Error> {
                let mut values = Map::new();
                while let Some(key) = map.next_key::<String>()? {
                    if values.contains_key(&key) {
                        return Err(de::Error::custom(format!("Duplicate key: {key}")));
                    }
                    let NullableStrictValue(value) = map.next_value()?;
                    values.insert(key, value);
                }
                Ok(NullableStrictValue(values.into()))
            }
        }
        deserializer.deserialize_any(StrictVisitor)
    }
}

/// Strict bounded JSON parser shared by rule-pack validation.
/// Rejects duplicate/escape-equivalent keys, non-finite numbers, and excessive trees.
pub fn parse_json_document(text: &str) -> Result<Value, Error> {
    if text.len() > 1_048_576 {
        return Err(fail("E_JSON_LIMIT", "Input exceeds 1 MiB"));
    }
    let NullableStrictValue(value) =
        serde_json::from_str(text).map_err(|e| fail("E_JSON_INVALID", e.to_string()))?;
    limits(&value, 0, &mut 0, 10_000).map_err(|_| fail("E_JSON_LIMIT", "Tree budget exceeded"))?;
    Ok(value)
}

pub fn parse_json(bytes: &[u8]) -> Result<Value, Error> {
    parse_ingress(bytes, false)
}
pub fn parse_native_json(bytes: &[u8]) -> Result<Value, Error> {
    parse_ingress(bytes, true)
}
fn parse_ingress(bytes: &[u8], allow_native: bool) -> Result<Value, Error> {
    if bytes.len() > if allow_native { 4_194_304 } else { 1_048_576 } {
        return Err(fail("E_V2_LIMIT", "Byte budget"));
    }
    let text = std::str::from_utf8(bytes).map_err(|e| fail("E_V2_UNICODE", e.to_string()))?;
    let StrictValue(value) = serde_json::from_str(text).map_err(|e| {
        let msg = e.to_string();
        let code = if msg.contains("E_V2_DUPLICATE_KEY") {
            "E_V2_DUPLICATE_KEY"
        } else if msg.contains("E_V2_VALUE") {
            "E_V2_VALUE"
        } else {
            "E_V2_JSON"
        };
        fail(code, msg)
    })?;
    let native = allow_native && value["schemaVersion"] == "2.1.0";
    require(native || bytes.len() <= 1_048_576, "E_V2_LIMIT")?;
    limits(&value, 0, &mut 0, if native { 100_000 } else { 10_000 })?;
    Ok(value)
}
pub fn parse_project(bytes: &[u8]) -> Result<Value, Error> {
    let v = parse_ingress(bytes, true)?;
    if v["schemaVersion"] != "2.1.0" {
        return Err(fail("E_V2_VERSION", "Unsupported version; expected 2.1.0"));
    }
    static NATIVE: OnceLock<jsonschema::Validator> = OnceLock::new();
    let validator = NATIVE.get_or_init(|| {
        jsonschema::validator_for(
            &serde_json::from_str(NATIVE_SCHEMA_JSON).expect("native schema JSON"),
        )
        .expect("native schema")
    });
    if let Some(e) = validator.iter_errors(&v).next() {
        return Err(fail("E_NATIVE_SCHEMA", e.to_string()));
    }
    native_semantics(&v)?;
    Ok(v)
}
fn quote(s: &str) -> String {
    let mut o = String::from("\"");
    for c in s.chars() {
        match c {
            '"' | '\\' => {
                o.push('\\');
                o.push(c);
            }
            c if (c as u32) < 32 => o.push_str(&format!("\\u{:04x}", c as u32)),
            _ => o.push(c),
        }
    }
    o.push('"');
    o
}
pub fn canonical(v: &Value) -> String {
    match v {
        Value::Bool(b) => format!("[\"b\",{b}]"),
        Value::Number(n) => {
            let x = n.as_f64().expect("validated number");
            let bits = if x == 0.0 { 0 } else { x.to_bits() };
            format!("[\"n\",\"{bits:016x}\"]")
        }
        Value::String(s) => format!("[\"s\",{}]", quote(s)),
        Value::Array(a) => format!(
            "[\"a\",[{}]]",
            a.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        Value::Object(m) => {
            let mut keys: Vec<_> = m.keys().collect();
            keys.sort();
            format!(
                "[\"o\",[{}]]",
                keys.iter()
                    .map(|k| format!("[{},{}]", quote(k), canonical(&m[*k])))
                    .collect::<Vec<_>>()
                    .join(",")
            )
        }
        Value::Null => panic!("null prohibited"),
    }
}
pub fn content_digest(v: &Value) -> String {
    let mut content = v.clone();
    content
        .as_object_mut()
        .expect("project")
        .remove("revisionId");
    let mut h = Sha256::new();
    h.update(b"tora-v2-hash/1\ndocument-content\n");
    h.update(canonical(&content).as_bytes());
    format!(
        "sha256:{}",
        h.finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    )
}
fn arr<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    v.get(key)
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
fn s<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or("")
}
fn require(ok: bool, code: &'static str) -> Result<(), Error> {
    if ok {
        Ok(())
    } else {
        Err(fail(code, "Semantic rule rejected document"))
    }
}
fn cycle(edges: &std::collections::BTreeMap<String, Vec<String>>) -> Result<(), Error> {
    fn walk(
        node: &str,
        edges: &std::collections::BTreeMap<String, Vec<String>>,
        active: &mut std::collections::BTreeSet<String>,
        done: &mut std::collections::BTreeSet<String>,
    ) -> Result<(), Error> {
        if done.contains(node) {
            return Ok(());
        }
        require(active.insert(node.into()), "E_V2_CYCLE")?;
        if let Some(children) = edges.get(node) {
            for child in children {
                walk(child, edges, active, done)?;
            }
        }
        active.remove(node);
        done.insert(node.into());
        Ok(())
    }
    let mut active = std::collections::BTreeSet::new();
    let mut done = std::collections::BTreeSet::new();
    for key in edges.keys() {
        walk(key, edges, &mut active, &mut done)?;
    }
    Ok(())
}
fn ancestor_stage_id<'a>(
    mut component: &'a Value,
    objects: &std::collections::BTreeMap<&str, &'a Value>,
) -> Option<&'a str> {
    let mut depth = 0;
    loop {
        if s(component, "contract") == "native.stage3d.v1" {
            return Some(s(component, "id"));
        }
        depth += 1;
        if depth >= 64 {
            return None;
        }
        component = objects.get(component.get("parentId")?.as_str()?)?;
    }
}
fn live_lineage(component: &Value, objects: &std::collections::BTreeMap<&str, &Value>) -> bool {
    let mut current = component;
    let mut depth = 0;
    loop {
        if current["prototype"] == true {
            return false;
        }
        match current.get("parentId").and_then(Value::as_str) {
            Some(parent) => {
                depth += 1;
                if depth >= 64 {
                    return false;
                }
                match objects.get(parent) {
                    Some(value) => current = value,
                    None => return false,
                }
            }
            None => return true,
        }
    }
}
fn native_semantics(v: &Value) -> Result<(), Error> {
    use std::collections::{BTreeMap, BTreeSet};
    let mut ids = BTreeSet::new();
    for key in [
        "scenes",
        "components",
        "variables",
        "gameplay",
        "events",
        "eventBindings",
        "assets",
    ] {
        for x in arr(v, key) {
            require(ids.insert(s(x, "id")), "E_NATIVE_DUPLICATE")?;
            require(
                !["constructor", "prototype", "__proto__"].contains(&s(x, "id")),
                "E_NATIVE_ID",
            )?;
        }
    }
    let tombstones: Vec<_> = arr(v, "tombstones")
        .iter()
        .map(|x| x.as_str().unwrap())
        .collect();
    require(
        tombstones.iter().all(|id| !ids.contains(id)),
        "E_NATIVE_TOMBSTONE",
    )?;
    let map = |key| {
        arr(v, key)
            .iter()
            .map(|x| (s(x, "id"), x))
            .collect::<BTreeMap<_, _>>()
    };
    let scenes = map("scenes");
    let objects = map("components");
    let variables = map("variables");
    let behaviors = map("gameplay");
    let event_defs = map("events");
    let valid_slot = |component: &Value, slot: &str, asset: &Value| {
        let mime = s(asset, "mime");
        if s(component, "contract") != "native.mesh3d.v1" {
            if slot == "font" {
                return matches!(
                    s(component, "contract"),
                    "native.text.v1" | "native.button.v1"
                ) && mime == "font/woff2";
            }
            if slot == "source"
                && matches!(
                    s(component, "contract"),
                    "native.text.v1" | "native.button.v1"
                )
            {
                return mime.starts_with("image/") || mime.starts_with("audio/");
            }
            return slot == "source" && mime.starts_with("image/");
        }
        match slot {
            "source" => {
                mime == "model/gltf-binary"
                    || (mime == "model/tora-mesh"
                        && s(&component["parameters"], "primitive") != "model")
            }
            "texture" | "normalMap" | "emissiveMap" => mime.starts_with("image/"),
            _ => false,
        }
    };
    let assets = map("assets");
    for asset in assets.values() {
        require(
            asset["bytes"].as_u64().is_some_and(|bytes| {
                bytes > 0
                    && bytes
                        <= if s(asset, "mime") == "font/woff2" {
                            256_000
                        } else {
                            1_048_576
                        }
            }),
            "E_NATIVE_ASSET",
        )?;
    }
    require(
        scenes.contains_key(s(&v["base"], "startScene")),
        "E_NATIVE_REFERENCE",
    )?;
    require(
        arr(v, "gameplay").len() + arr(v, "eventBindings").len() <= 512,
        "E_NATIVE_LIMIT",
    )?;
    let mut edges = BTreeMap::new();
    for c in objects.values() {
        require(scenes.contains_key(s(c, "sceneId")), "E_NATIVE_REFERENCE")?;
        if s(c, "contract") == "native.mesh3d.v1" {
            require(c.get("parentId").is_some(), "E_NATIVE_PARENT")?;
        }
        if let Some(parent) = c.get("parentId") {
            let id = parent.as_str().unwrap();
            let p = objects
                .get(id)
                .ok_or_else(|| fail("E_NATIVE_REFERENCE", "parent"))?;
            let valid_parent = if s(c, "contract") == "native.mesh3d.v1" {
                ["native.stage3d.v1", "native.mesh3d.v1"].contains(&s(p, "contract"))
            } else {
                ["native.group.v1", "native.button.v1"].contains(&s(p, "contract"))
            };
            require(
                s(c, "sceneId") == s(p, "sceneId") && valid_parent,
                "E_NATIVE_PARENT",
            )?;
            edges.insert(s(c, "id").to_owned(), vec![id.to_owned()]);
        }
        let mut slots = BTreeSet::new();
        let contract = s(c, "contract");
        for slot in arr(c, "assetSlots") {
            let slot_id = s(slot, "slotId");
            let asset = assets
                .get(s(slot, "assetId"))
                .ok_or_else(|| fail("E_NATIVE_REFERENCE", "asset slot"))?;
            require(slots.insert(slot_id), "E_NATIVE_ASSET")?;
            if matches!(
                contract,
                "native.mesh3d.v1"
                    | "native.stage3d.v1"
                    | "native.image.v1"
                    | "native.sprite.v1"
                    | "native.walk-sprite.v1"
                    | "native.text.v1"
                    | "native.button.v1"
            ) {
                require(valid_slot(c, slot_id, asset), "E_NATIVE_ASSET_MIME")?;
            }
        }
        if contract == "native.mesh3d.v1"
            && matches!(s(&c["parameters"], "primitive"), "mesh" | "model")
        {
            require(slots.contains("source"), "E_NATIVE_ASSET")?;
        }
        if s(c, "contract") == "native.text.v1" {
            let text = s(&c["parameters"], "text");
            for part in text.split("{{").skip(1) {
                if let Some((id, _)) = part.split_once("}}")
                    && !id.is_empty()
                    && id
                        .chars()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "_.-".contains(c))
                {
                    require(variables.contains_key(id), "E_NATIVE_REFERENCE")?;
                }
            }
        }
    }
    cycle(&edges)?;
    for c in objects.values() {
        let mut current = *c;
        let mut depth = 0;
        while let Some(parent) = current.get("parentId") {
            depth += 1;
            require(depth < 64, "E_NATIVE_LIMIT")?;
            current = objects[parent.as_str().unwrap()];
        }
    }
    let validate_animation = |behavior: &Value, step: &Value| -> Result<(), Error> {
        let prop = s(step, "property");
        let is_mesh3d = s(objects[s(behavior, "componentId")], "contract") == "native.mesh3d.v1";
        if ["z", "rx", "ry", "rz", "scaleZ"].contains(&prop) {
            require(is_mesh3d, "E_NATIVE_PROPERTY")?;
        }
        if step["fromCurrent"] == true {
            let allowed = if is_mesh3d {
                ["x", "y", "z", "rx", "ry", "rz", "opacity"].contains(&prop)
            } else {
                ["x", "y", "opacity"].contains(&prop)
            };
            require(allowed, "E_NATIVE_PROPERTY")?;
        }
        if s(behavior, "kind") == "animation-sequence" {
            require(
                !(step["fromCurrent"] == true && step.get("from").is_some()),
                "E_NATIVE_PROPERTY",
            )?;
        }
        Ok(())
    };
    for b in behaviors.values() {
        require(
            objects.contains_key(s(b, "componentId")),
            "E_NATIVE_REFERENCE",
        )?;
        if s(b, "kind") == "animation" {
            validate_animation(b, &b["parameters"])?;
        }
        if s(b, "kind") == "animation-sequence" {
            for step in arr(&b["parameters"], "steps") {
                validate_animation(b, step)?;
            }
        }
        if s(b, "kind") == "erase-mask" {
            require(
                ["native.image.v1", "native.rectangle.v1"]
                    .contains(&s(objects[s(b, "componentId")], "contract")),
                "E_NATIVE_PROPERTY",
            )?;
            if let Some(variable_id) = b["parameters"]
                .get("progressVariableId")
                .and_then(|value| value.as_str())
            {
                require(
                    variables
                        .get(variable_id)
                        .is_some_and(|variable| variable["initial"].is_number()),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(b, "kind") == "draw-stroke" {
            require(
                s(objects[s(b, "componentId")], "contract") == "native.group.v1",
                "E_NATIVE_PROPERTY",
            )?;
            if s(&b["parameters"], "mode") == "path-trace" {
                require(
                    objects.contains_key(s(&b["parameters"], "followComponentId"))
                        && b["parameters"].get("followSpeed").is_some(),
                    "E_NATIVE_REFERENCE",
                )?;
            }
            if let Some(variable_id) = b["parameters"]
                .get("inkVariableId")
                .and_then(|value| value.as_str())
            {
                require(
                    variables
                        .get(variable_id)
                        .is_some_and(|variable| variable["initial"].is_number()),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(b, "kind") == "physics-joint" {
            let owner = objects[s(b, "componentId")];
            let anchor = objects.get(s(&b["parameters"], "anchorComponentId"));
            require(
                anchor.is_some_and(|a| {
                    s(a, "id") != s(owner, "id") && s(a, "sceneId") == s(owner, "sceneId")
                }) && behaviors.values().any(|other| {
                    s(other, "kind") == "physics-body"
                        && s(other, "componentId") == s(b, "componentId")
                        && s(&other["parameters"], "mode") == "dynamic"
                }),
                "E_NATIVE_PHYSICS",
            )?;
        }
        if s(b, "kind") == "instance-state" {
            require(
                b["parameters"]["hp"].as_f64().unwrap()
                    <= b["parameters"]["maxHp"].as_f64().unwrap(),
                "E_NATIVE_PROPERTY",
            )?;
        }
        if s(b, "kind") == "steer" {
            let parameters = &b["parameters"];
            require(
                (s(parameters, "targetMode") != "component"
                    || objects.contains_key(s(parameters, "targetComponentId")))
                    && (s(parameters, "targetMode") != "nearest-team"
                        || parameters.get("team").is_some()),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if s(b, "kind") == "value-meter" {
            require(
                b["parameters"]["max"].as_f64().unwrap() > b["parameters"]["min"].as_f64().unwrap(),
                "E_NATIVE_REFERENCE",
            )?;
            if b["parameters"].get("instanceField").is_some() {
                require(
                    b["parameters"].get("variableId").is_none(),
                    "E_NATIVE_REFERENCE",
                )?;
            } else {
                require(
                    variables
                        .get(s(&b["parameters"], "variableId"))
                        .is_some_and(|variable| variable["initial"].is_number()),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(b, "kind") == "hold-charge" {
            require(
                variables
                    .get(s(&b["parameters"], "variableId"))
                    .is_some_and(|variable| variable["initial"].is_number())
                    && b["parameters"]["max"].as_f64().unwrap()
                        > b["parameters"]["min"].as_f64().unwrap(),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if s(b, "kind") == "virtual-joystick" {
            let owner = objects[s(b, "componentId")];
            require(
                !["native.stage3d.v1", "native.mesh3d.v1"].contains(&s(owner, "contract")),
                "E_NATIVE_PROPERTY",
            )?;
            for key in [
                "axisXVariableId",
                "axisYVariableId",
                "angleVariableId",
                "magnitudeVariableId",
            ] {
                if let Some(var_id) = b["parameters"].get(key).and_then(|v| v.as_str()) {
                    require(
                        variables
                            .get(var_id)
                            .is_some_and(|v| v["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
            if let Some(move_id) = b["parameters"]
                .get("moveComponentId")
                .and_then(|v| v.as_str())
            {
                require(
                    objects.get(move_id).is_some_and(|t| {
                        s(t, "sceneId") == s(owner, "sceneId")
                            && !["native.stage3d.v1", "native.mesh3d.v1"]
                                .contains(&s(t, "contract"))
                    }),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(b, "kind") == "fps-controller-3d" {
            let owner = objects[s(b, "componentId")];
            require(
                s(owner, "contract") == "native.stage3d.v1"
                    && behaviors
                        .values()
                        .filter(|other| {
                            s(other, "kind") == "fps-controller-3d"
                                && s(other, "componentId") == s(owner, "id")
                        })
                        .count()
                        == 1
                    && !behaviors.values().any(|other| {
                        ["orbit-3d", "lane-runner-3d"].contains(&s(other, "kind"))
                            && s(other, "componentId") == s(owner, "id")
                    }),
                "E_NATIVE_PHYSICS",
            )?;
            let min_p = b["parameters"]
                .get("minPitch")
                .and_then(|v| v.as_f64())
                .unwrap_or(-0.75);
            let max_p = b["parameters"]
                .get("maxPitch")
                .and_then(|v| v.as_f64())
                .unwrap_or(0.75);
            require(min_p <= max_p, "E_NATIVE_PROPERTY")?;
            if let (Some(min_y), Some(max_y)) = (
                b["parameters"].get("minYaw").and_then(|v| v.as_f64()),
                b["parameters"].get("maxYaw").and_then(|v| v.as_f64()),
            ) {
                require(min_y <= max_y, "E_NATIVE_PROPERTY")?;
            }
            for joy_key in ["joystickBehaviorId", "aimJoystickBehaviorId"] {
                if let Some(joy_id) = b["parameters"].get(joy_key).and_then(|v| v.as_str()) {
                    require(
                        behaviors.get(joy_id).is_some_and(|joy| {
                            s(joy, "kind") == "virtual-joystick"
                                && objects
                                    .get(s(joy, "componentId"))
                                    .is_some_and(|c| s(c, "sceneId") == s(owner, "sceneId"))
                        }),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
            for key in ["moveXVariableId", "moveYVariableId"] {
                if let Some(var_id) = b["parameters"].get(key).and_then(|v| v.as_str()) {
                    require(
                        variables
                            .get(var_id)
                            .is_some_and(|v| v["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
        }
        if s(b, "kind") == "orbit-3d" {
            let owner = objects[s(b, "componentId")];
            require(
                s(owner, "contract") == "native.stage3d.v1"
                    && behaviors
                        .values()
                        .filter(|other| {
                            s(other, "kind") == "orbit-3d"
                                && s(other, "componentId") == s(owner, "id")
                        })
                        .count()
                        == 1
                    && !behaviors.values().any(|other| {
                        ["fps-controller-3d", "lane-runner-3d"].contains(&s(other, "kind"))
                            && s(other, "componentId") == s(owner, "id")
                    }),
                "E_NATIVE_PHYSICS",
            )?;
            let min_p = b["parameters"]
                .get("minPitch")
                .and_then(|v| v.as_f64())
                .unwrap_or(-1.35);
            let max_p = b["parameters"]
                .get("maxPitch")
                .and_then(|v| v.as_f64())
                .unwrap_or(1.35);
            require(min_p <= max_p, "E_NATIVE_PROPERTY")?;
            let min_d = b["parameters"]
                .get("minDistance")
                .and_then(|v| v.as_f64())
                .unwrap_or(3.0);
            let max_d = b["parameters"]
                .get("maxDistance")
                .and_then(|v| v.as_f64())
                .unwrap_or(16.0);
            require(min_d <= max_d, "E_NATIVE_PROPERTY")?;
        }
        if s(b, "kind") == "lane-runner-3d" {
            let owner = objects[s(b, "componentId")];
            require(
                s(owner, "contract") == "native.stage3d.v1"
                    && behaviors
                        .values()
                        .filter(|other| {
                            s(other, "kind") == "lane-runner-3d"
                                && s(other, "componentId") == s(owner, "id")
                        })
                        .count()
                        == 1
                    && !behaviors.values().any(|other| {
                        ["fps-controller-3d", "orbit-3d"].contains(&s(other, "kind"))
                            && s(other, "componentId") == s(owner, "id")
                    }),
                "E_NATIVE_PHYSICS",
            )?;
            let target_id = s(&owner["parameters"], "followTargetId");
            let target = objects.get(target_id);
            require(
                target.is_some_and(|target| {
                    s(target, "contract") == "native.mesh3d.v1"
                        && s(target, "sceneId") == s(owner, "sceneId")
                        && ancestor_stage_id(target, &objects) == Some(s(owner, "id"))
                        && live_lineage(target, &objects)
                }),
                "E_NATIVE_REFERENCE",
            )?;
            for key in ["progressVariableId", "laneVariableId"] {
                if let Some(variable_id) = b["parameters"].get(key).and_then(Value::as_str) {
                    require(
                        variables
                            .get(variable_id)
                            .is_some_and(|variable| variable["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
            if let Some(finish_z) = b["parameters"].get("finishZ").and_then(Value::as_f64) {
                require(
                    finish_z < target.unwrap()["parameters"]["z"].as_f64().unwrap(),
                    "E_NATIVE_PROPERTY",
                )?;
            }
        }
        if ["crowd-swarm-3d", "gate-3d"].contains(&s(b, "kind")) {
            let owner = objects[s(b, "componentId")];
            let stage_id = ancestor_stage_id(owner, &objects);
            require(
                s(owner, "contract") == "native.mesh3d.v1"
                    && live_lineage(owner, &objects)
                    && stage_id.is_some_and(|id| {
                        behaviors.values().any(|other| {
                            s(other, "kind") == "lane-runner-3d" && s(other, "componentId") == id
                        })
                    }),
                "E_NATIVE_PHYSICS",
            )?;
            require(
                behaviors
                    .values()
                    .filter(|other| {
                        s(other, "kind") == s(b, "kind")
                            && s(other, "componentId") == s(owner, "id")
                    })
                    .count()
                    == 1,
                "E_NATIVE_PHYSICS",
            )?;
        }
        if s(b, "kind") == "crowd-swarm-3d" {
            require(
                variables
                    .get(s(&b["parameters"], "countVariableId"))
                    .is_some_and(|variable| variable["initial"].is_number()),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if s(b, "kind") == "gate-3d" {
            require(
                variables
                    .get(s(&b["parameters"], "targetVariableId"))
                    .is_some_and(|variable| variable["initial"].is_number()),
                "E_NATIVE_REFERENCE",
            )?;
            require(
                s(&b["parameters"], "op") != "div"
                    || b["parameters"]["value"].as_f64() != Some(0.0),
                "E_NATIVE_PROPERTY",
            )?;
            if let Some(pair_id) = b["parameters"].get("pairedGateId").and_then(Value::as_str) {
                let owner = objects[s(b, "componentId")];
                let paired = objects.get(pair_id);
                require(
                    paired.is_some_and(|paired| {
                        pair_id != s(b, "componentId")
                            && s(paired, "sceneId") == s(owner, "sceneId")
                            && ancestor_stage_id(paired, &objects)
                                == ancestor_stage_id(owner, &objects)
                            && behaviors.values().any(|other| {
                                s(other, "kind") == "gate-3d" && s(other, "componentId") == pair_id
                            })
                    }),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(b, "kind") == "merge-grid" {
            let owner = objects[s(b, "componentId")];
            let params = &b["parameters"];
            require(
                s(owner, "contract") == "native.group.v1"
                    && live_lineage(owner, &objects)
                    && behaviors
                        .values()
                        .filter(|other| {
                            s(other, "kind") == "merge-grid"
                                && s(other, "componentId") == s(owner, "id")
                        })
                        .count()
                        == 1
                    && !behaviors.values().any(|other| {
                        s(other, "componentId") == s(owner, "id")
                            && ["drag", "motion"].contains(&s(other, "kind"))
                    }),
                "E_NATIVE_GRID",
            )?;
            let prototypes = arr(params, "tierPrototypeIds");
            let unique: BTreeSet<_> = prototypes.iter().map(|id| id.as_str().unwrap()).collect();
            require(
                prototypes.len() as u64 == params["maxTier"].as_u64().unwrap()
                    && unique.len() == prototypes.len(),
                "E_NATIVE_GRID",
            )?;
            for prototype_id in unique {
                require(
                    objects.get(prototype_id).is_some_and(|prototype| {
                        prototype["prototype"] == true
                            && s(prototype, "sceneId") == s(owner, "sceneId")
                            && !["native.stage3d.v1", "native.mesh3d.v1"]
                                .contains(&s(prototype, "contract"))
                    }),
                    "E_NATIVE_PROTOTYPE",
                )?;
            }
            for key in [
                "scoreVariableId",
                "highestTierVariableId",
                "occupiedCountVariableId",
            ] {
                if let Some(variable_id) = params.get(key).and_then(Value::as_str) {
                    require(
                        variables
                            .get(variable_id)
                            .is_some_and(|variable| variable["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
        }
        if s(b, "kind") == "cube-maze-3d" {
            let owner = objects[s(b, "componentId")];
            require(
                s(owner, "contract") == "native.stage3d.v1"
                    && behaviors
                        .values()
                        .filter(|other| {
                            s(other, "kind") == "cube-maze-3d"
                                && s(other, "componentId") == s(owner, "id")
                        })
                        .count()
                        == 1,
                "E_NATIVE_PHYSICS",
            )?;
            // The schema constrains these counts to integers in 4..=16.
            let params = &b["parameters"];
            let grid_size = params["gridSize"].as_f64().unwrap() as i64;
            let axis_grid = |key: &str| params[key].as_f64().map_or(grid_size, |n| n as i64);
            let (gx, gy, gz) = (
                axis_grid("gridSizeX"),
                axis_grid("gridSizeY"),
                axis_grid("gridSizeZ"),
            );
            let face_grid = |face: &str| match face {
                "left" | "right" => (gz, gy),
                "top" | "bottom" => (gx, gz),
                _ => (gx, gy),
            };
            let paths = b["parameters"]["paths"]
                .as_array()
                .ok_or_else(|| fail("E_NATIVE_PROPERTY", "cube maze paths"))?;
            require(!paths.is_empty() && paths.len() <= 48, "E_NATIVE_PROPERTY")?;
            let mut path_ids = BTreeSet::new();
            let mut face_cells: BTreeMap<&str, BTreeSet<(i64, i64)>> = BTreeMap::new();
            let mut parsed: Vec<ParsedCubePath<'_>> = Vec::new();
            for item in paths {
                let pid = s(item, "id");
                require(path_ids.insert(pid), "E_NATIVE_PROPERTY")?;
                let face = s(item, "face");
                require(
                    ["front", "right", "back", "left", "top", "bottom"].contains(&face),
                    "E_NATIVE_PROPERTY",
                )?;
                let pts = item["points"]
                    .as_array()
                    .ok_or_else(|| fail("E_NATIVE_PROPERTY", "cube path points"))?;
                require((2..=24).contains(&pts.len()), "E_NATIVE_PROPERTY")?;
                let mut coords: Vec<(i64, i64)> = Vec::with_capacity(pts.len());
                let (cols, rows) = face_grid(face);
                for pt in pts {
                    let pair = pt
                        .as_array()
                        .ok_or_else(|| fail("E_NATIVE_PROPERTY", "cube point pair"))?;
                    require(pair.len() == 2, "E_NATIVE_PROPERTY")?;
                    let x = pair[0].as_f64().unwrap() as i64;
                    let y = pair[1].as_f64().unwrap() as i64;
                    require(
                        (0..=cols).contains(&x) && (0..=rows).contains(&y),
                        "E_NATIVE_PROPERTY",
                    )?;
                    coords.push((x, y));
                }
                let mut occupied = BTreeSet::new();
                for i in 0..(coords.len() - 1) {
                    let (x, y) = coords[i];
                    let (tx, ty) = coords[i + 1];
                    let dx = (tx - x).signum();
                    let dy = (ty - y).signum();
                    require((dx == 0) != (dy == 0), "E_NATIVE_PROPERTY")?;
                    let steps = (tx - x).abs() + (ty - y).abs();
                    let start = if i == 0 { 0 } else { 1 };
                    for step in start..=steps {
                        require(
                            occupied.insert((x + dx * step, y + dy * step)),
                            "E_NATIVE_PROPERTY",
                        )?;
                    }
                }
                let fset = face_cells.entry(face).or_default();
                for cell in &occupied {
                    require(fset.insert(*cell), "E_NATIVE_PROPERTY")?;
                }
                let head = coords[coords.len() - 1];
                let neck = coords[coords.len() - 2];
                let dir = ((head.0 - neck.0).signum(), (head.1 - neck.1).signum());
                parsed.push((face, head, dir, occupied));
            }
            let mut active: Vec<bool> = vec![true; parsed.len()];
            let mut remaining = parsed.len();
            while remaining > 0 {
                let mut found = None;
                for idx in 0..parsed.len() {
                    if !active[idx] {
                        continue;
                    }
                    let (face, head, dir, _) = &parsed[idx];
                    let mut blocked = false;
                    let mut x = head.0 + dir.0;
                    let mut y = head.1 + dir.1;
                    let (cols, rows) = face_grid(face);
                    while (0..=cols).contains(&x) && (0..=rows).contains(&y) {
                        if parsed.iter().enumerate().any(|(j, other)| {
                            j != idx && active[j] && other.0 == *face && other.3.contains(&(x, y))
                        }) {
                            blocked = true;
                            break;
                        }
                        x += dir.0;
                        y += dir.1;
                    }
                    if !blocked {
                        found = Some(idx);
                        break;
                    }
                }
                let idx = found.ok_or_else(|| fail("E_NATIVE_PROPERTY", "deadlocked cube maze"))?;
                active[idx] = false;
                remaining -= 1;
            }
            for key in ["clearedVariableId", "totalVariableId"] {
                if let Some(vid) = b["parameters"].get(key).and_then(|v| v.as_str())
                    && !vid.is_empty()
                {
                    require(
                        variables
                            .get(vid)
                            .is_some_and(|var| var["type"] == "number"),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
            if let Some(hid) = b["parameters"]
                .get("highlightPathId")
                .and_then(|v| v.as_str())
                && !hid.is_empty()
            {
                require(path_ids.contains(hid), "E_NATIVE_REFERENCE")?;
            }
        }
        if ["steer-3d", "animate-3d", "projectile-3d"].contains(&s(b, "kind")) {
            require(
                s(objects[s(b, "componentId")], "contract") == "native.mesh3d.v1",
                "E_NATIVE_PHYSICS",
            )?;
            if s(b, "kind") == "steer-3d"
                && let Some(tid) = b["parameters"]
                    .get("targetComponentId")
                    .and_then(|v| v.as_str())
                && !tid.is_empty()
            {
                require(
                    objects
                        .get(tid)
                        .is_some_and(|o| s(o, "contract") == "native.mesh3d.v1"),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(b, "kind") == "ui-anchor-3d" {
            let owner = objects[s(b, "componentId")];
            require(
                !["native.stage3d.v1", "native.mesh3d.v1"].contains(&s(owner, "contract"))
                    && owner["prototype"] == false,
                "E_NATIVE_LAYOUT",
            )?;
            let mut ancestor = owner;
            while let Some(parent) = ancestor.get("parentId").and_then(|v| v.as_str()) {
                ancestor = objects[parent];
                require(ancestor["prototype"] == false, "E_NATIVE_LAYOUT")?;
            }
            require(
                behaviors
                    .values()
                    .filter(|other| {
                        s(other, "componentId") == s(owner, "id")
                            && s(other, "kind") == "ui-anchor-3d"
                    })
                    .count()
                    == 1,
                "E_NATIVE_LAYOUT",
            )?;
            require(
                !behaviors.values().any(|other| {
                    s(other, "componentId") == s(owner, "id")
                        && ["responsive-layout", "drag", "motion"].contains(&s(other, "kind"))
                }),
                "E_NATIVE_LAYOUT",
            )?;
            let target_id = b["parameters"]
                .get("targetId")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let target = objects
                .get(target_id)
                .copied()
                .ok_or_else(|| fail("E_NATIVE_REFERENCE", "Missing ui-anchor-3d target"))?;
            require(
                s(target, "contract") == "native.mesh3d.v1"
                    && s(target, "sceneId") == s(owner, "sceneId"),
                "E_NATIVE_REFERENCE",
            )?;
            let mut target_anc = target;
            loop {
                require(target_anc["prototype"] == false, "E_NATIVE_REFERENCE")?;
                match target_anc.get("parentId").and_then(|v| v.as_str()) {
                    Some(parent) => target_anc = objects[parent],
                    None => break,
                }
            }
            let min_sz = b["parameters"]
                .get("minSizePx")
                .and_then(|v| v.as_f64())
                .unwrap_or(48.0);
            let max_sz = b["parameters"]
                .get("maxSizePx")
                .and_then(|v| v.as_f64())
                .unwrap_or(260.0);
            require(min_sz <= max_sz, "E_NATIVE_PROPERTY")?;
        }
    }
    for board in behaviors
        .values()
        .filter(|behavior| s(behavior, "kind") == "match-board")
    {
        let component = objects[s(board, "componentId")];
        let rows = board["parameters"]["rows"].as_u64().unwrap();
        let columns = board["parameters"]["columns"].as_u64().unwrap();
        let tiles: Vec<_> = behaviors
            .values()
            .filter(|tile| {
                s(tile, "kind") == "match-tile"
                    && s(objects[s(tile, "componentId")], "parentId") == s(component, "id")
            })
            .collect();
        require(
            s(component, "contract") == "native.group.v1"
                && component["prototype"] == false
                && tiles.len() as u64 == rows * columns,
            "E_NATIVE_MATCH_BOARD",
        )?;
        require(
            behaviors
                .values()
                .filter(|other| {
                    s(other, "kind") == "match-board"
                        && s(other, "componentId") == s(component, "id")
                })
                .count()
                == 1,
            "E_NATIVE_MATCH_BOARD",
        )?;
        require(
            !behaviors.values().any(|other| {
                s(other, "componentId") == s(component, "id")
                    && ["drag", "motion"].contains(&s(other, "kind"))
            }),
            "E_NATIVE_MATCH_BOARD",
        )?;
        let mut coordinates = BTreeSet::new();
        let mut tile_ids = BTreeSet::new();
        let mut groups = BTreeSet::new();
        for tile in tiles {
            let target = objects[s(tile, "componentId")];
            let row = tile["parameters"]["row"].as_u64().unwrap();
            let column = tile["parameters"]["column"].as_u64().unwrap();
            require(
                row < rows
                    && tile_ids.insert(s(tile, "componentId"))
                    && column < columns
                    && coordinates.insert((row, column))
                    && s(target, "contract") == "native.button.v1"
                    && target["prototype"] == false,
                "E_NATIVE_MATCH_BOARD",
            )?;
            require(
                !behaviors.values().any(|other| {
                    s(other, "componentId") == s(target, "id")
                        && ["drag", "motion"].contains(&s(other, "kind"))
                }),
                "E_NATIVE_MATCH_BOARD",
            )?;
            groups.insert(s(&tile["parameters"], "group"));
        }
        require(groups.len() >= 3, "E_NATIVE_MATCH_BOARD")?;
        let mut ancestor = component;
        loop {
            require(ancestor["prototype"] == false, "E_NATIVE_MATCH_BOARD")?;
            match ancestor.get("parentId") {
                Some(parent) => ancestor = objects[parent.as_str().unwrap()],
                None => break,
            }
        }
    }
    for behavior in behaviors
        .values()
        .filter(|behavior| s(behavior, "kind") == "responsive-layout")
    {
        let component = objects[s(behavior, "componentId")];
        require(
            s(component, "contract") == "native.group.v1",
            "E_NATIVE_LAYOUT",
        )?;
        require(
            component["prototype"] == true
                || !behaviors.values().any(|other| {
                    s(other, "componentId") == s(component, "id")
                        && ["drag", "motion"].contains(&s(other, "kind"))
                }),
            "E_NATIVE_LAYOUT",
        )?;
        require(
            behaviors
                .values()
                .filter(|other| {
                    s(other, "componentId") == s(component, "id")
                        && s(other, "kind") == "responsive-layout"
                })
                .count()
                == 1,
            "E_NATIVE_LAYOUT",
        )?;
        let mut ancestor = component;
        while let Some(parent) = ancestor.get("parentId") {
            ancestor = objects[parent.as_str().unwrap()];
            require(ancestor["prototype"] == false, "E_NATIVE_LAYOUT")?;
        }
    }
    fn condition(c: &Value, variables: &BTreeMap<&str, &Value>, depth: usize) -> Result<(), Error> {
        require(depth < 8, "E_NATIVE_LIMIT")?;
        if let Some(items) = c.get("all").or_else(|| c.get("any")) {
            for item in items.as_array().unwrap() {
                condition(item, variables, depth + 1)?;
            }
        } else if c.get("instanceField").is_some() {
            require(
                ["self", "other"].contains(&s(c, "instanceTarget")),
                "E_NATIVE_CONDITION",
            )?;
            let field = s(c, "instanceField");
            require(
                ["hp", "value", "tag"].contains(&field),
                "E_NATIVE_CONDITION",
            )?;
            let expected_string = field == "tag";
            if let Some(other_id) = c.get("compareVariableId").and_then(|v| v.as_str()) {
                let other = variables
                    .get(other_id)
                    .ok_or_else(|| fail("E_NATIVE_CONDITION", "instance compare variable"))?;
                let ok = if expected_string {
                    other["initial"].is_string()
                } else {
                    other["initial"].is_number()
                };
                require(ok, "E_NATIVE_CONDITION")?;
            } else {
                let ok = if expected_string {
                    c["value"].is_string()
                } else {
                    c["value"].is_number()
                };
                require(ok, "E_NATIVE_CONDITION")?;
            }
            if expected_string {
                require(["eq", "ne"].contains(&s(c, "op")), "E_NATIVE_CONDITION")?;
            }
        } else {
            let var = variables
                .get(s(c, "variableId"))
                .ok_or_else(|| fail("E_NATIVE_REFERENCE", "condition variable"))?;
            if let Some(other_id) = c.get("compareVariableId").and_then(|v| v.as_str()) {
                let other = variables
                    .get(other_id)
                    .ok_or_else(|| fail("E_NATIVE_CONDITION", "condition compare variable"))?;
                require(
                    same_type(&var["initial"], &other["initial"]),
                    "E_NATIVE_CONDITION",
                )?;
            } else {
                require(
                    same_type(&var["initial"], &c["value"]),
                    "E_NATIVE_CONDITION",
                )?;
            }
        }
        Ok(())
    }
    fn same_type(a: &Value, b: &Value) -> bool {
        a.is_number() && b.is_number()
            || a.is_boolean() && b.is_boolean()
            || a.is_string() && b.is_string()
    }
    for e in arr(v, "events") {
        for key in ["componentId", "otherId"] {
            if let Some(id) = e.get(key) {
                require(
                    objects.contains_key(id.as_str().unwrap()),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if let Some(id) = e.get("sceneId") {
            require(
                scenes.contains_key(id.as_str().unwrap()),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if let Some(id) = e.get("variableId") {
            require(
                variables.contains_key(id.as_str().unwrap()),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if let Some(id) = e.get("behaviorId") {
            let expected = match s(e, "kind") {
                "jointBreak" => Some("physics-joint"),
                "timer" => Some("timer"),
                "gridMerge" | "gridMaxTier" | "gridFull" => Some("merge-grid"),
                "animationComplete" => Some("animation-sequence"),
                _ => None,
            };
            if let Some(expected) = expected {
                require(
                    behaviors
                        .get(id.as_str().unwrap())
                        .is_some_and(|b| s(b, "kind") == expected),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
        if s(e, "kind") == "orbitStart" {
            let cid = s(e, "componentId");
            require(
                behaviors
                    .values()
                    .any(|b| s(b, "kind") == "orbit-3d" && s(b, "componentId") == cid),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if ["runnerLaneChange", "runnerFinish"].contains(&s(e, "kind")) {
            let cid = s(e, "componentId");
            require(
                behaviors
                    .values()
                    .any(|b| s(b, "kind") == "lane-runner-3d" && s(b, "componentId") == cid),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if s(e, "kind") == "gatePass" {
            let cid = s(e, "componentId");
            require(
                behaviors
                    .values()
                    .any(|b| s(b, "kind") == "gate-3d" && s(b, "componentId") == cid),
                "E_NATIVE_REFERENCE",
            )?;
        }
        if ["cubePathRelease", "cubePathBlocked", "cubeMazeComplete"].contains(&s(e, "kind")) {
            let cid = s(e, "componentId");
            require(
                behaviors
                    .values()
                    .any(|b| s(b, "kind") == "cube-maze-3d" && s(b, "componentId") == cid),
                "E_NATIVE_REFERENCE",
            )?;
        }
    }
    for b in arr(v, "eventBindings") {
        require(
            event_defs.contains_key(s(b, "eventId")),
            "E_NATIVE_REFERENCE",
        )?;
        if let Some(c) = b.get("condition") {
            condition(c, &variables, 0)?;
        }
        for a in arr(b, "actions") {
            let kind = s(a, "kind");
            if ["add", "set"].contains(&kind) {
                let variable = variables
                    .get(s(a, "variableId"))
                    .ok_or_else(|| fail("E_NATIVE_REFERENCE", "action variable"))?;
                require(
                    same_type(&variable["initial"], &a["value"]),
                    "E_NATIVE_VARIABLE",
                )?;
            }
            if [
                "setComponent",
                "setAsset",
                "resetMatch",
                "hintMatch",
                "copyMatchAsset",
            ]
            .contains(&kind)
            {
                let component = objects
                    .get(s(a, "componentId"))
                    .ok_or_else(|| fail("E_NATIVE_REFERENCE", "action component"))?;
                if kind == "copyMatchAsset" {
                    require(
                        s(component, "contract") == "native.image.v1"
                            && behaviors.values().any(|behavior| {
                                s(behavior, "kind") == "match-board"
                                    && s(behavior, "componentId") == s(a, "boardId")
                            }),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
                if kind == "hintMatch" {
                    require(
                        behaviors.values().any(|behavior| {
                            s(behavior, "kind") == "match-board"
                                && s(behavior, "componentId") == s(component, "id")
                        }),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
                if kind == "setComponent" {
                    static COMPONENT_PARAM_VALIDATORS: OnceLock<
                        std::collections::BTreeMap<(String, String), (Value, jsonschema::Validator)>,
                    > = OnceLock::new();
                    let validators = COMPONENT_PARAM_VALIDATORS.get_or_init(|| {
                        let schema: Value =
                            serde_json::from_str(NATIVE_SCHEMA_JSON).expect("native schema");
                        let mut map = std::collections::BTreeMap::new();
                        for variant in schema["properties"]["components"]["items"]["oneOf"]
                            .as_array()
                            .expect("native component variants")
                        {
                            let contract = variant["properties"]["contract"]["const"]
                                .as_str()
                                .expect("component contract const")
                                .to_owned();
                            if let Some(props) =
                                variant["properties"]["parameters"]["properties"].as_object()
                            {
                                for (key, descriptor) in props {
                                    let validator = jsonschema::validator_for(descriptor)
                                        .expect("native parameter descriptor");
                                    map.insert(
                                        (contract.clone(), key.clone()),
                                        (descriptor.clone(), validator),
                                    );
                                }
                            }
                        }
                        map
                    });
                    let Some((descriptor, validator)) = validators
                        .get(&(s(component, "contract").to_owned(), s(a, "key").to_owned()))
                    else {
                        return Err(fail("E_NATIVE_PROPERTY", "unknown component property"));
                    };
                    if let Some(variable_id) =
                        a.get("valueVariableId").and_then(|value| value.as_str())
                    {
                        require(a.get("value").is_none(), "E_NATIVE_PROPERTY")?;
                        let variable = variables.get(variable_id).ok_or_else(|| {
                            fail("E_NATIVE_REFERENCE", "component value variable")
                        })?;
                        let type_ok = match descriptor.get("type").and_then(|t| t.as_str()) {
                            Some("number" | "integer") => variable["initial"].is_number(),
                            Some("boolean") => variable["initial"].is_boolean(),
                            Some("string") => variable["initial"].is_string(),
                            None if descriptor.get("enum").is_some() => {
                                variable["initial"].is_string()
                            }
                            _ => false,
                        };
                        require(type_ok, "E_NATIVE_PROPERTY")?;
                    } else {
                        require(validator.is_valid(&a["value"]), "E_NATIVE_PROPERTY")?;
                    }
                    if s(a, "key") == "text" {
                        for part in s(a, "value").split("{{").skip(1) {
                            if let Some((id, _)) = part.split_once("}}")
                                && !id.is_empty()
                                && id.chars().all(|c| {
                                    c.is_ascii_lowercase()
                                        || c.is_ascii_digit()
                                        || "_.-".contains(c)
                                })
                            {
                                require(variables.contains_key(id), "E_NATIVE_REFERENCE")?;
                            }
                        }
                    }
                }
                if kind == "setAsset" {
                    require(
                        matches!(
                            s(component, "contract"),
                            "native.image.v1"
                                | "native.sprite.v1"
                                | "native.walk-sprite.v1"
                                | "native.mesh3d.v1"
                                | "native.text.v1"
                                | "native.button.v1"
                        ) && assets.get(s(a, "assetId")).is_some_and(|asset| {
                            valid_slot(component, a["slotId"].as_str().unwrap_or("source"), asset)
                        }),
                        "E_NATIVE_ASSET",
                    )?;
                }
            }
            if kind == "changeScene" {
                require(scenes.contains_key(s(a, "sceneId")), "E_NATIVE_REFERENCE")?;
            }
            if ["moveToComponent", "returnToOrigin"].contains(&kind) {
                require(
                    objects.contains_key(s(a, "componentId")),
                    "E_NATIVE_REFERENCE",
                )?;
                require(
                    a["seconds"]
                        .as_f64()
                        .is_some_and(|seconds| (0.02..=2.0).contains(&seconds)),
                    "E_NATIVE_ACTION",
                )?;
                if kind == "moveToComponent" {
                    require(
                        objects.contains_key(s(a, "targetComponentId")),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
            if kind == "spawnAt" {
                require(
                    objects
                        .get(s(a, "prototypeId"))
                        .is_some_and(|object| object["prototype"] == true)
                        && objects.contains_key(s(a, "targetComponentId")),
                    "E_NATIVE_REFERENCE",
                )?;
            }
            if kind == "clearStrokes" {
                require(
                    behaviors.values().any(|behavior| {
                        s(behavior, "kind") == "draw-stroke"
                            && s(behavior, "componentId") == s(a, "componentId")
                    }),
                    "E_NATIVE_REFERENCE",
                )?;
            }
            if kind == "resetMask" {
                require(
                    behaviors.values().any(|behavior| {
                        s(behavior, "kind") == "erase-mask"
                            && s(behavior, "componentId") == s(a, "componentId")
                    }),
                    "E_NATIVE_REFERENCE",
                )?;
            }
            if kind == "raycast3d" {
                require(
                    objects
                        .get(s(a, "stageId"))
                        .is_some_and(|stage| s(stage, "contract") == "native.stage3d.v1"),
                    "E_NATIVE_PHYSICS",
                )?;
            }
            if kind == "spawnAt3d" {
                require(
                    objects.get(s(a, "prototypeId")).is_some_and(|o| {
                        o["prototype"] == true && s(o, "contract") == "native.mesh3d.v1"
                    }),
                    "E_NATIVE_PROTOTYPE",
                )?;
            }
            if kind == "launch3d" {
                require(
                    objects.get(s(a, "prototypeId")).is_some_and(|o| {
                        o["prototype"] == true && s(o, "contract") == "native.mesh3d.v1"
                    }),
                    "E_NATIVE_PROTOTYPE",
                )?;
                for comp_key in ["fromComponentId", "targetComponentId"] {
                    if let Some(cid) = a.get(comp_key).and_then(Value::as_str) {
                        require(
                            objects
                                .get(cid)
                                .is_some_and(|o| s(o, "contract") == "native.mesh3d.v1"),
                            "E_NATIVE_PROTOTYPE",
                        )?;
                    }
                }
            }
            if kind == "floatingText"
                && let Some(fid) = a.get("fontAssetId").and_then(Value::as_str)
            {
                require(
                    assets
                        .get(fid)
                        .is_some_and(|asset| s(asset, "mime") == "font/woff2"),
                    "E_NATIVE_ACTION",
                )?;
            }
            if kind == "playModelAnimation" {
                require(
                    objects
                        .get(s(a, "componentId"))
                        .is_some_and(|o| s(o, "contract") == "native.mesh3d.v1"),
                    "E_NATIVE_ACTION",
                )?;
            }
            if kind == "random" {
                require(
                    variables
                        .get(s(a, "variableId"))
                        .is_some_and(|variable| variable["initial"].is_number())
                        && a["min"]
                            .as_f64()
                            .zip(a["max"].as_f64())
                            .is_some_and(|(min, max)| max >= min),
                    "E_NATIVE_VARIABLE",
                )?;
            }
            if kind == "modifyInstanceState" {
                let field = s(a, "field");
                require(["hp", "value", "tag"].contains(&field), "E_NATIVE_ACTION")?;
                require(
                    ["self", "other", "component"].contains(&s(a, "target")),
                    "E_NATIVE_ACTION",
                )?;
                if s(a, "target") == "component" {
                    require(
                        behaviors.values().any(|behavior| {
                            s(behavior, "kind") == "instance-state"
                                && s(behavior, "componentId") == s(a, "componentId")
                        }),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
                require(
                    a.get("value").is_some() != a.get("variableId").is_some(),
                    "E_NATIVE_ACTION",
                )?;
                if let Some(variable_id) = a.get("variableId").and_then(|value| value.as_str()) {
                    let variable = variables
                        .get(variable_id)
                        .ok_or_else(|| fail("E_NATIVE_REFERENCE", "instance value variable"))?;
                    let ok = if field == "tag" {
                        variable["initial"].is_string()
                    } else {
                        variable["initial"].is_number()
                    };
                    require(ok, "E_NATIVE_VARIABLE")?;
                } else {
                    let ok = if field == "tag" {
                        a["value"].as_str().is_some_and(|v| v.len() <= 32)
                    } else {
                        a["value"].is_number()
                    };
                    require(ok, "E_NATIVE_ACTION")?;
                }
                require(field != "tag" || s(a, "op") == "set", "E_NATIVE_ACTION")?;
            }
            if kind == "launchToward" {
                require(
                    behaviors.values().any(|behavior| {
                        s(behavior, "kind") == "physics-body"
                            && s(behavior, "componentId") == s(a, "componentId")
                            && s(&behavior["parameters"], "mode") == "dynamic"
                    }),
                    "E_NATIVE_PHYSICS",
                )?;
                match s(a, "targetMode") {
                    "component" => require(
                        objects.contains_key(s(a, "targetComponentId")),
                        "E_NATIVE_REFERENCE",
                    )?,
                    "angle-variable" => require(
                        variables
                            .get(s(a, "angleVariableId"))
                            .is_some_and(|variable| variable["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?,
                    "nearest-team" => require(
                        ["neutral", "player", "enemy", "hazard", "pickup"].contains(&s(a, "team")),
                        "E_NATIVE_REFERENCE",
                    )?,
                    _ => {}
                }
                require(
                    a.get("speed").is_some() != a.get("speedVariableId").is_some(),
                    "E_NATIVE_PHYSICS",
                )?;
                if let Some(variable_id) = a.get("speedVariableId").and_then(|value| value.as_str())
                {
                    require(
                        variables
                            .get(variable_id)
                            .is_some_and(|variable| variable["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?;
                } else {
                    require(
                        a["speed"]
                            .as_f64()
                            .is_some_and(|speed| (1.0..=4000.0).contains(&speed)),
                        "E_NATIVE_ACTION",
                    )?;
                }
            }
            if ["setVelocity", "applyImpulse", "setPosition"].contains(&kind) {
                require(
                    behaviors.values().any(|behavior| {
                        s(behavior, "componentId") == s(a, "componentId")
                            && ["physics-body", "physics-3d"].contains(&s(behavior, "kind"))
                    }),
                    "E_NATIVE_PHYSICS",
                )?;
                let pairs = match kind {
                    "setVelocity" => [("vx", "vxVariableId"), ("vy", "vyVariableId")],
                    "applyImpulse" => [("ix", "vxVariableId"), ("iy", "vyVariableId")],
                    _ => [("x", "xVariableId"), ("y", "yVariableId")],
                };
                for (lit, vid) in pairs {
                    require(
                        a.get(lit).is_some() != a.get(vid).is_some(),
                        "E_NATIVE_ACTION",
                    )?;
                }
            }
            if kind == "compute" {
                let op = s(a, "op");
                require(
                    variables
                        .get(s(a, "variableId"))
                        .is_some_and(|variable| variable["initial"].is_number()),
                    "E_NATIVE_VARIABLE",
                )?;
                require(
                    ["floor", "ceil", "abs", "clamp"].contains(&op)
                        || a.get("value").is_some()
                        || a.get("operandVariableId").is_some(),
                    "E_NATIVE_VARIABLE",
                )?;
                if let Some(other_id) = a.get("operandVariableId").and_then(|value| value.as_str())
                {
                    require(
                        variables
                            .get(other_id)
                            .is_some_and(|variable| variable["initial"].is_number()),
                        "E_NATIVE_VARIABLE",
                    )?;
                } else if ["div", "mod"].contains(&op) {
                    require(
                        a["value"].as_f64().is_some_and(|v| v != 0.0),
                        "E_NATIVE_VARIABLE",
                    )?;
                }
                if op == "clamp" {
                    require(
                        a["min"]
                            .as_f64()
                            .zip(a["max"].as_f64())
                            .is_some_and(|(min, max)| max >= min),
                        "E_NATIVE_VARIABLE",
                    )?;
                }
            }
            for key in [
                "vxVariableId",
                "vyVariableId",
                "xVariableId",
                "yVariableId",
                "countVariableId",
            ] {
                if let Some(variable_id) = a.get(key).and_then(|value| value.as_str()) {
                    require(
                        variables
                            .get(variable_id)
                            .is_some_and(|variable| variable["initial"].is_number()),
                        "E_NATIVE_REFERENCE",
                    )?;
                }
            }
            if kind == "spawnInGrid" {
                let grid = behaviors.get(s(a, "behaviorId"));
                require(
                    grid.is_some_and(|grid| {
                        s(grid, "kind") == "merge-grid"
                            && a.get("tier").and_then(Value::as_u64).is_none_or(|tier| {
                                tier >= 1 && tier <= grid["parameters"]["maxTier"].as_u64().unwrap()
                            })
                    }),
                    "E_NATIVE_GRID",
                )?;
            }
            if kind == "spawn" {
                require(
                    objects
                        .get(s(a, "prototypeId"))
                        .is_some_and(|o| o["prototype"] == true),
                    "E_NATIVE_REFERENCE",
                )?;
            }
            if a.get("behaviorId").is_some() {
                let required = match kind {
                    "animate" | "stopAnimation" => {
                        require(
                            behaviors.get(s(a, "behaviorId")).is_some_and(|b| {
                                ["animation", "animation-sequence"].contains(&s(b, "kind"))
                            }),
                            "E_NATIVE_REFERENCE",
                        )?;
                        continue;
                    }
                    "emit" => "emitter",
                    "playAudio" => "audio",
                    "setPathEdge" => "path-network",
                    "setPathGate" => "path-gate",
                    "spawnInGrid" => "merge-grid",
                    "startTimer" | "stopTimer" | "resetTimer" => "timer",
                    _ => "",
                };
                require(
                    behaviors
                        .get(s(a, "behaviorId"))
                        .is_some_and(|b| s(b, "kind") == required),
                    "E_NATIVE_REFERENCE",
                )?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn native_conformance_and_schema_identity() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/native/conformance.json");
        let rows: Value = serde_json::from_slice(&std::fs::read(root).unwrap()).unwrap();
        for row in rows.as_array().unwrap() {
            let bytes = serde_json::to_vec(&row["document"]).unwrap();
            let result = parse_project(&bytes);
            assert_eq!(
                result.is_ok(),
                row["valid"].as_bool().unwrap(),
                "{} {:?}",
                row["id"],
                result.as_ref().err()
            );
            if let Ok(value) = result {
                assert_eq!(content_digest(&value), row["contentHash"]);
            }
        }
        let mut h = Sha256::new();
        h.update(NATIVE_SCHEMA_JSON.as_bytes());
        let hex = h
            .finalize()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        assert_eq!(hex, generated_v21::NATIVE_SCHEMA_SHA256);
    }
    #[test]
    fn responsive_layout_supports_prototype_roots_and_static_groups() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/native/conformance.json");
        let rows: Value = serde_json::from_slice(&std::fs::read(root).unwrap()).unwrap();
        let mut document = rows
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["valid"] == true)
            .unwrap()["document"]
            .clone();
        let scene = document["base"]["startScene"].clone();
        document["components"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id":"responsive-test", "label":"Layout", "contract":"native.group.v1",
                "sceneId":scene, "order":100, "transform":[1,0,0,1,0,0],
                "parameters":{"width":80,"height":80,"visible":true,"opacity":1,"clip":false},
                "assetSlots":[], "prototype":false
            }));
        document["gameplay"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id":"responsive-test.layout", "componentId":"responsive-test",
                "kind":"responsive-layout", "parameters":{"x":300,"y":0,"scaleX":1,"scaleY":1}
            }));
        assert!(parse_project(&serde_json::to_vec(&document).unwrap()).is_ok());
        let mut prototype = document.clone();
        prototype["components"]
            .as_array_mut()
            .unwrap()
            .last_mut()
            .unwrap()["prototype"] = true.into();
        assert!(parse_project(&serde_json::to_vec(&prototype).unwrap()).is_ok());
        let mut moving_prototype = prototype.clone();
        moving_prototype["gameplay"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id":"responsive-test.motion", "componentId":"responsive-test",
                "kind":"motion", "parameters":{"vx":0,"vy":20,"gravity":0}
            }));
        assert!(parse_project(&serde_json::to_vec(&moving_prototype).unwrap()).is_ok());
        document["gameplay"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id":"responsive-test.motion", "componentId":"responsive-test",
                "kind":"motion", "parameters":{"vx":0,"vy":20,"gravity":0}
            }));
        assert_eq!(
            parse_project(&serde_json::to_vec(&document).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_LAYOUT"
        );
    }

    #[test]
    fn match_board_requires_a_complete_grid_and_valid_hint_source() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../fixtures/native/conformance.json");
        let corpus: Value = serde_json::from_slice(&std::fs::read(root).unwrap()).unwrap();
        let mut document = corpus
            .as_array()
            .unwrap()
            .iter()
            .find(|row| row["valid"] == true)
            .unwrap()["document"]
            .clone();
        let scene = document["base"]["startScene"].clone();
        document["components"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id":"test-board", "label":"Board", "contract":"native.group.v1",
                "sceneId":scene, "order":100, "transform":[1,0,0,1,0,0],
                "parameters":{"width":200,"height":200,"visible":true,"opacity":1,"clip":false},
                "assetSlots":[], "prototype":false
            }));
        document["gameplay"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id":"test-board.rules", "componentId":"test-board", "kind":"match-board",
                "parameters":{"rows":3,"columns":3,"seed":17}
            }));
        for row in 0..3 {
            for column in 0..3 {
                let id = format!("test-cell-{}-{}", row, column);
                document["components"].as_array_mut().unwrap().push(serde_json::json!({
                    "id":id, "label":"Crop", "contract":"native.button.v1", "parentId":"test-board",
                    "sceneId":scene, "order":column+row*3, "transform":[1,0,0,1,column*50,row*50],
                    "parameters":{"width":48,"height":48,"visible":true,"opacity":1,"enabled":true,"fill":"#ffffff","stroke":"#000000","strokeWidth":0,"radius":4,"hoverFill":"#ffffff","pressedFill":"#cccccc","disabledFill":"#888888"},
                    "assetSlots":[], "prototype":false
                }));
                document["gameplay"].as_array_mut().unwrap().push(serde_json::json!({
                    "id":format!("{}.type",id), "componentId":id, "kind":"match-tile",
                    "parameters":{"row":row,"column":column,"group":(["carrot","corn","pumpkin"][(row+column)%3])}
                }));
            }
        }
        assert!(parse_project(&serde_json::to_vec(&document).unwrap()).is_ok());
        document["gameplay"]
            .as_array_mut()
            .unwrap()
            .last_mut()
            .unwrap()["parameters"]["column"] = 1.into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&document).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_MATCH_BOARD"
        );
    }

    #[test]
    fn native_expansion_packs_have_valid_and_invalid_conformance() {
        fn document() -> Value {
            let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../fixtures/native/conformance.json");
            let rows: Value = serde_json::from_slice(&std::fs::read(root).unwrap()).unwrap();
            rows.as_array()
                .unwrap()
                .iter()
                .find(|row| row["valid"] == true)
                .unwrap()["document"]
                .clone()
        }
        fn accept(document: &Value) {
            assert!(parse_project(&serde_json::to_vec(document).unwrap()).is_ok());
        }
        let mut gestures = document();
        gestures["gameplay"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"gesture.zone","componentId":"tap.background","kind":"drop-zone","parameters":{"acceptTags":[],"snapMode":"center","capacity":1,"onOccupied":"swap","radiusPx":0,"highlightColor":"#ffffff"}}),
            serde_json::json!({"id":"gesture.hold","componentId":"tap.background","kind":"hold-charge","parameters":{"dragMode":"anywhere","variableId":"score","ratePerSecond":2,"min":0,"max":10,"pingPong":false,"resetOnRelease":true}}),
        ]);
        gestures["events"].as_array_mut().unwrap().push(serde_json::json!({"id":"gesture.drop","kind":"dragDrop","componentId":"tap.background","otherId":"tap.target"}));
        gestures["eventBindings"].as_array_mut().unwrap().push(serde_json::json!({"id":"gesture.binding","eventId":"gesture.drop","actions":[{"kind":"despawn","target":"both"}]}));
        accept(&gestures);

        let mut entities = document();
        entities["gameplay"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"entity.state","componentId":"tap.background","kind":"instance-state","parameters":{"hp":2,"maxHp":2,"value":0,"tag":"enemy","team":"enemy"}}),
            serde_json::json!({"id":"entity.body","componentId":"tap.background","kind":"physics-body","parameters":{"mode":"dynamic","shape":"circle","restitution":0.8,"friction":0,"linearDamping":0,"gravity":0,"maxSpeed":900,"restSpeed":1,"restDelaySeconds":0.1,"wallBounce":false,"spinToRotation":false,"mass":1,"collisionGroup":"enemy"}}),
            serde_json::json!({"id":"entity.steer","componentId":"tap.background","kind":"steer","parameters":{"mode":"chase","targetMode":"nearest-team","team":"player","speed":100,"turnRateDegPerSec":360,"maxRangePx":0,"orientToVelocity":true}}),
        ]);
        entities["events"].as_array_mut().unwrap().push(serde_json::json!({"id":"entity.depleted","kind":"instanceDepleted","componentId":"tap.background"}));
        entities["eventBindings"].as_array_mut().unwrap().push(serde_json::json!({"id":"entity.binding","eventId":"entity.depleted","actions":[{"kind":"random","variableId":"score","min":0,"max":4,"integer":true},{"kind":"launchToward","componentId":"tap.background","targetMode":"nearest-team","team":"player","speed":100}]}));
        accept(&entities);

        let mut canvas = document();
        canvas["components"].as_array_mut().unwrap().push(serde_json::json!({"id":"canvas.field","label":"Field","contract":"native.group.v1","sceneId":"scene.play","order":100,"transform":[1,0,0,1,0,0],"parameters":{"width":390,"height":700,"visible":true,"opacity":1,"clip":false},"assetSlots":[],"prototype":false}));
        canvas["gameplay"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"canvas.mask","componentId":"tap.background","kind":"erase-mask","parameters":{"mode":"erase","brushRadiusPx":24,"gridSize":24,"targetPercent":75,"progressVariableId":"score","maskColor":"#dceeff"}}),
            serde_json::json!({"id":"canvas.draw","componentId":"canvas.field","kind":"draw-stroke","parameters":{"mode":"slice-blade","maxPoints":64,"minSegmentPx":8,"maxStrokes":4,"strokeWidth":12,"color":"#ffffff"}}),
            serde_json::json!({"id":"canvas.body","componentId":"tap.background","kind":"physics-body","parameters":{"mode":"dynamic","shape":"circle","restitution":0.8,"friction":0,"linearDamping":0,"gravity":0,"maxSpeed":900,"restSpeed":1,"restDelaySeconds":0.1,"wallBounce":false,"spinToRotation":false,"mass":1,"collisionGroup":"prop"}}),
            serde_json::json!({"id":"canvas.joint","componentId":"tap.background","kind":"physics-joint","parameters":{"kind":"distance","anchorComponentId":"tap.target","lengthPx":100,"breakable":true,"drawRope":true,"ropeColor":"#ffffff","ropeWidth":2}}),
        ]);
        canvas["events"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"canvas.complete","kind":"maskComplete","componentId":"tap.background"}),
            serde_json::json!({"id":"canvas.break","kind":"jointBreak","componentId":"tap.background","behaviorId":"canvas.joint"}),
        ]);
        canvas["eventBindings"].as_array_mut().unwrap().push(serde_json::json!({"id":"canvas.binding","eventId":"canvas.complete","actions":[{"kind":"clearStrokes","componentId":"canvas.field"},{"kind":"resetMask","componentId":"tap.background"}]}));
        accept(&canvas);

        let mut invalid = gestures.clone();
        invalid["gameplay"]
            .as_array_mut()
            .unwrap()
            .last_mut()
            .unwrap()["parameters"]["variableId"] = "missing".into();
        let error = parse_project(&serde_json::to_vec(&invalid).unwrap()).unwrap_err();
        assert_eq!(error.code, "E_NATIVE_REFERENCE", "{}", error.message);
        let mut invalid_joint = canvas.clone();
        invalid_joint["gameplay"]
            .as_array_mut()
            .unwrap()
            .last_mut()
            .unwrap()["parameters"]["anchorComponentId"] = "missing".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid_joint).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PHYSICS"
        );

        let mut static_joint = canvas.clone();
        static_joint["gameplay"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|b| b["id"] == "canvas.body")
            .unwrap()["parameters"]["mode"] = "static".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&static_joint).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PHYSICS"
        );

        let mut clamp_ok = entities.clone();
        clamp_ok["eventBindings"].as_array_mut().unwrap().push(serde_json::json!({"id":"entity.clamp","eventId":"entity.depleted","actions":[{"kind":"compute","variableId":"score","op":"clamp","min":0,"max":10}]}));
        accept(&clamp_ok);

        let mut bad_mod = entities.clone();
        bad_mod["eventBindings"].as_array_mut().unwrap().push(serde_json::json!({"id":"entity.badmod","eventId":"entity.depleted","actions":[{"kind":"modifyInstanceState","target":"component","componentId":"tap.background","field":"hp","op":"sub"}]}));
        assert_eq!(
            parse_project(&serde_json::to_vec(&bad_mod).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_ACTION"
        );

        let mut bad_meter = entities.clone();
        bad_meter["gameplay"].as_array_mut().unwrap().push(serde_json::json!({"id":"entity.meter","componentId":"tap.background","kind":"value-meter","parameters":{"variableId":"score","min":10,"max":5,"axis":"x","direction":"positive","smoothingSeconds":0.1}}));
        assert_eq!(
            parse_project(&serde_json::to_vec(&bad_meter).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_REFERENCE"
        );

        let mut fps = document();
        fps["components"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"fps.stage","label":"Stage","contract":"native.stage3d.v1","sceneId":"scene.play","order":1,"transform":[1,0,0,1,0,0],"parameters":{"width":390,"height":700,"visible":true,"opacity":1,"skyColor":"#182640","hemiSkyColor":"#dbeafe","hemiGroundColor":"#263854","hemiIntensity":1.7,"sunColor":"#fff0cf","sunIntensity":2.1,"sunX":-7,"sunY":16,"sunZ":9,"cameraX":0,"cameraY":1.6,"cameraZ":6,"cameraFov":66,"landscapeCameraX":0,"landscapeCameraY":1.6,"landscapeCameraZ":6,"landscapeCameraFov":52,"lookAtX":0,"lookAtY":1.5,"lookAtZ":-4},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"fps.drone","label":"Drone","contract":"native.mesh3d.v1","parentId":"fps.stage","sceneId":"scene.play","order":2,"transform":[1,0,0,1,0,0],"parameters":{"width":80,"height":80,"visible":true,"opacity":1,"primitive":"box","x":0,"y":1.5,"z":-4,"rx":0,"ry":0,"rz":0,"sx":1,"sy":1,"sz":1,"color":"#ef5b4c","useTexture":false},"assetSlots":[],"prototype":true}),
            serde_json::json!({"id":"fps.joy","label":"Joy","contract":"native.group.v1","sceneId":"scene.play","order":3,"transform":[1,0,0,1,20,520],"parameters":{"width":130,"height":130,"visible":true,"opacity":1,"clip":false},"assetSlots":[],"prototype":false}),
        ]);
        fps["gameplay"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"fps.joy.stick","componentId":"fps.joy","kind":"virtual-joystick","parameters":{"mode":"fixed","radiusPx":50,"deadZone":0.12}}),
            serde_json::json!({"id":"fps.ctrl","componentId":"fps.stage","kind":"fps-controller-3d","parameters":{"x":0,"y":1.6,"z":6,"yaw":0,"pitch":0,"moveSpeed":5.5,"lookSensitivity":0.006,"joystickBehaviorId":"fps.joy.stick"}}),
            serde_json::json!({"id":"fps.steer","componentId":"fps.drone","kind":"steer-3d","parameters":{"mode":"chase-camera","speed":1.5}}),
        ]);
        fps["events"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"fps.hit","kind":"raycastHit3d","componentId":"fps.drone","otherId":"fps.stage"}),
            serde_json::json!({"id":"fps.jstart","kind":"joystickStart","componentId":"fps.joy"}),
        ]);
        fps["eventBindings"].as_array_mut().unwrap().push(serde_json::json!({"id":"fps.bind","eventId":"fps.jstart","actions":[{"kind":"spawnAt3d","prototypeId":"fps.drone","x":0,"y":1.5,"z":-4},{"kind":"raycast3d","stageId":"fps.stage","mode":"crosshair","targetTeam":"enemy"}]}));
        accept(&fps);

        let mut bad_fps = fps.clone();
        bad_fps["gameplay"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|b| b["id"] == "fps.ctrl")
            .unwrap()["componentId"] = "fps.joy".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&bad_fps).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PHYSICS"
        );

        let mut aim_fps = fps.clone();
        let ctrl = aim_fps["gameplay"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|b| b["id"] == "fps.ctrl")
            .unwrap();
        ctrl["parameters"]["moveSpeed"] = 0.into();
        ctrl["parameters"]["aimJoystickBehaviorId"] = "fps.joy.stick".into();
        ctrl["parameters"]["aimTurnSpeed"] = 1.8.into();
        accept(&aim_fps);

        let mut bad_aim_joy = aim_fps.clone();
        bad_aim_joy["gameplay"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|b| b["id"] == "fps.ctrl")
            .unwrap()["parameters"]["aimJoystickBehaviorId"] = "missing".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&bad_aim_joy).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_REFERENCE"
        );

        let mut anchored = document();
        anchored["components"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"a3d.stage","label":"Stage","contract":"native.stage3d.v1","sceneId":"scene.play","order":1,"transform":[1,0,0,1,0,0],"parameters":{"width":390,"height":700,"visible":true,"opacity":1,"skyColor":"#182640","hemiSkyColor":"#dbeafe","hemiGroundColor":"#263854","hemiIntensity":1.7,"sunColor":"#fff0cf","sunIntensity":2.1,"sunX":-7,"sunY":16,"sunZ":9,"cameraX":0,"cameraY":4,"cameraZ":5,"cameraFov":38,"landscapeCameraX":0,"landscapeCameraY":4,"landscapeCameraZ":5,"landscapeCameraFov":36,"lookAtX":0,"lookAtY":0,"lookAtZ":0},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"a3d.carrot","label":"Carrot","contract":"native.mesh3d.v1","parentId":"a3d.stage","sceneId":"scene.play","order":2,"transform":[1,0,0,1,0,0],"parameters":{"width":80,"height":80,"visible":true,"opacity":1,"primitive":"box","x":0,"y":0,"z":0,"rx":0,"ry":0,"rz":0,"sx":1,"sy":1,"sz":1,"color":"#ff8833","useTexture":false},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"a3d.ring","label":"Ring","contract":"native.button.v1","sceneId":"scene.play","order":3,"transform":[1,0,0,1,0,0],"parameters":{"width":64,"height":64,"visible":true,"opacity":1,"enabled":true,"fill":"#ffb84d22","stroke":"#ffb84d","strokeWidth":2,"radius":32,"hoverFill":"#ffb84d44","pressedFill":"#fff5e166","disabledFill":"#666666"},"assetSlots":[],"prototype":false}),
        ]);
        anchored["gameplay"].as_array_mut().unwrap().push(
            serde_json::json!({"id":"a3d.anchor","componentId":"a3d.ring","kind":"ui-anchor-3d","parameters":{"targetId":"a3d.carrot","offsetY":-20,"fitToProjectedBounds":true,"showHighlight":true}}),
        );
        accept(&anchored);

        let mut cuboid = anchored.clone();
        cuboid["gameplay"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({
                "id": "a3d.maze", "componentId": "a3d.stage", "kind": "cube-maze-3d",
                "parameters": {
                    "boxWidth": 1.5, "boxHeight": 0.5, "boxDepth": 1.0,
                    "gridSize": 4, "gridSizeX": 12, "gridSizeY": 6, "gridSizeZ": 8,
                    "paths": [
                        {"id":"f", "face":"front", "color":"#ffaa00", "points":[[11,6],[12,6]]},
                        {"id":"r", "face":"right", "color":"#ffaa00", "points":[[7,6],[8,6]]},
                        {"id":"t", "face":"top", "color":"#ffaa00", "points":[[11,8],[12,8]]}
                    ]
                }
            }));
        accept(&cuboid);
        let params = &mut cuboid["gameplay"]
            .as_array_mut()
            .unwrap()
            .last_mut()
            .unwrap()["parameters"];
        // Both heads are beyond the fallback grid. Each blocks the other's exit.
        params["paths"] = serde_json::json!([
            {"id":"a", "face":"front", "color":"#ffaa00", "points":[[5,6],[6,6]]},
            {"id":"b", "face":"front", "color":"#ffaa00", "points":[[10,6],[9,6]]}
        ]);
        assert_eq!(
            parse_project(&serde_json::to_vec(&cuboid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PROPERTY"
        );

        let mut bad_anchor_target = anchored.clone();
        bad_anchor_target["gameplay"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|b| b["id"] == "a3d.anchor")
            .unwrap()["parameters"]["targetId"] = "a3d.stage".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&bad_anchor_target).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_REFERENCE"
        );

        let mut bad_anchor_bounds = anchored.clone();
        let bad_params = &mut bad_anchor_bounds["gameplay"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|b| b["id"] == "a3d.anchor")
            .unwrap()["parameters"];
        bad_params["minSizePx"] = 180.into();
        bad_params["maxSizePx"] = 96.into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&bad_anchor_bounds).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PROPERTY"
        );
    }

    #[test]
    fn track_4_native_vocabulary_has_structural_and_semantic_validation() {
        fn document() -> Value {
            let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../../fixtures/native/conformance.json");
            let rows: Value = serde_json::from_slice(&std::fs::read(root).unwrap()).unwrap();
            rows.as_array()
                .unwrap()
                .iter()
                .find(|row| row["valid"] == true)
                .unwrap()["document"]
                .clone()
        }
        fn behavior_mut<'a>(document: &'a mut Value, id: &str) -> &'a mut Value {
            document["gameplay"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|b| b["id"] == id)
                .unwrap()
        }
        let mut doc = document();
        doc["variables"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"id":"count","label":"Count","type":"number","initial":1}));
        doc["components"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"runner.stage","label":"Stage","contract":"native.stage3d.v1","sceneId":"scene.play","order":100,"transform":[1,0,0,1,0,0],"parameters":{"width":390,"height":700,"visible":true,"opacity":1,"followTargetId":"runner.player","skyColor":"#182640","hemiSkyColor":"#dbeafe","hemiGroundColor":"#263854","hemiIntensity":1.7,"sunColor":"#fff0cf","sunIntensity":2.1,"sunX":-7,"sunY":16,"sunZ":9,"cameraX":0,"cameraY":6,"cameraZ":9,"cameraFov":45,"landscapeCameraX":0,"landscapeCameraY":6,"landscapeCameraZ":9,"landscapeCameraFov":40,"lookAtX":0,"lookAtY":0,"lookAtZ":-10},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"runner.player","label":"Player","contract":"native.mesh3d.v1","parentId":"runner.stage","sceneId":"scene.play","order":101,"transform":[1,0,0,1,0,0],"parameters":{"width":80,"height":80,"visible":true,"opacity":1,"primitive":"box","x":0,"y":0,"z":0,"rx":0,"ry":0,"rz":0,"sx":1,"sy":1,"sz":1,"color":"#ef5b4c","useTexture":false},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"runner.crowd","label":"Crowd","contract":"native.mesh3d.v1","parentId":"runner.stage","sceneId":"scene.play","order":102,"transform":[1,0,0,1,0,0],"parameters":{"width":80,"height":80,"visible":true,"opacity":1,"primitive":"box","x":0,"y":0,"z":0,"rx":0,"ry":0,"rz":0,"sx":1,"sy":1,"sz":1,"color":"#ef5b4c","useTexture":false},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"runner.gate","label":"Gate","contract":"native.mesh3d.v1","parentId":"runner.stage","sceneId":"scene.play","order":103,"transform":[1,0,0,1,0,0],"parameters":{"width":80,"height":80,"visible":true,"opacity":1,"primitive":"box","x":0,"y":0,"z":-5,"rx":0,"ry":0,"rz":0,"sx":1,"sy":1,"sz":1,"color":"#ef5b4c","useTexture":false},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"merge.board","label":"Board","contract":"native.group.v1","sceneId":"scene.play","order":110,"transform":[1,0,0,1,0,0],"parameters":{"width":200,"height":200,"visible":true,"opacity":1,"clip":false},"assetSlots":[],"prototype":false}),
            serde_json::json!({"id":"merge.one","label":"One","contract":"native.image.v1","sceneId":"scene.play","order":111,"transform":[1,0,0,1,0,0],"parameters":{"width":50,"height":50,"visible":true,"opacity":1,"fit":"contain"},"assetSlots":[],"prototype":true}),
            serde_json::json!({"id":"merge.two","label":"Two","contract":"native.image.v1","sceneId":"scene.play","order":112,"transform":[1,0,0,1,0,0],"parameters":{"width":50,"height":50,"visible":true,"opacity":1,"fit":"contain"},"assetSlots":[],"prototype":true}),
            serde_json::json!({"id":"brand.copy","label":"Copy","contract":"native.text.v1","sceneId":"scene.play","order":113,"transform":[1,0,0,1,0,0],"parameters":{"width":200,"height":60,"visible":true,"opacity":1,"text":"Play","fontSize":24,"fontFamily":"sans-serif","fontWeight":"700","align":"center","color":"#ffffff"},"assetSlots":[{"slotId":"font","assetId":"brand.font"}],"prototype":false}),
        ]);
        doc["gameplay"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"runner.rules","componentId":"runner.stage","kind":"lane-runner-3d","parameters":{"speed":8,"trackLength":120,"trackHalfWidth":4,"controlMode":"swipe-lanes","laneCount":3,"lateralSpeed":10,"dragSensitivity":0.01,"cameraOffsetX":0,"cameraOffsetY":6,"cameraOffsetZ":9,"lookAheadZ":-10,"progressVariableId":"score","laneVariableId":"score","finishZ":-120}}),
            serde_json::json!({"id":"runner.swarm","componentId":"runner.crowd","kind":"crowd-swarm-3d","parameters":{"countVariableId":"count","maxVisualUnits":48,"spacing":0.65,"bobAmplitude":0.08,"bobFrequency":8,"formation":"spiral"}}),
            serde_json::json!({"id":"runner.gate.rules","componentId":"runner.gate","kind":"gate-3d","parameters":{"op":"add","value":4,"targetVariableId":"count","width":2,"hideOnPass":true,"minResult":0}}),
            serde_json::json!({"id":"merge.rules","componentId":"merge.board","kind":"merge-grid","parameters":{"rows":2,"columns":2,"cellWidth":60,"cellHeight":60,"gapPx":4,"maxTier":2,"tierPrototypeIds":["merge.one","merge.two"],"scoreVariableId":"score","highestTierVariableId":"score","occupiedCountVariableId":"count"}}),
            serde_json::json!({"id":"merge.sequence","componentId":"merge.board","kind":"animation-sequence","parameters":{"steps":[{"property":"x","from":0,"to":10,"seconds":1,"easing":"linear"},{"property":"opacity","fromCurrent":true,"to":0,"seconds":0.5}],"loop":false}}),
        ]);
        doc["events"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"runner.finished","kind":"runnerFinish","componentId":"runner.stage"}),
            serde_json::json!({"id":"runner.passed","kind":"gatePass","componentId":"runner.gate"}),
            serde_json::json!({"id":"merge.merged","kind":"gridMerge","behaviorId":"merge.rules"}),
            serde_json::json!({"id":"merge.completed","kind":"animationComplete","behaviorId":"merge.sequence"}),
        ]);
        doc["eventBindings"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"runner.spawn","eventId":"runner.passed","actions":[{"kind":"spawnInGrid","behaviorId":"merge.rules","tier":1}]}),
            serde_json::json!({"id":"merge.animate","eventId":"merge.merged","actions":[{"kind":"animate","behaviorId":"merge.sequence"}]}),
        ]);
        doc["assets"].as_array_mut().unwrap().extend([
            serde_json::json!({"id":"brand.font","hash":format!("sha256:{}", "a".repeat(64)),"mime":"font/woff2","bytes":1024,"rights":"Test font"}),
            serde_json::json!({"id":"brand.image","hash":format!("sha256:{}", "b".repeat(64)),"mime":"image/webp","bytes":1024,"rights":"Test image"}),
        ]);
        assert!(parse_project(&serde_json::to_vec(&doc).unwrap()).is_ok());

        let mut invalid = doc.clone();
        behavior_mut(&mut invalid, "runner.gate.rules")["parameters"]["op"] = "div".into();
        behavior_mut(&mut invalid, "runner.gate.rules")["parameters"]["value"] = 0.into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PROPERTY"
        );

        let mut invalid = doc.clone();
        invalid["variables"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|v| v["id"] == "count")
            .unwrap()["type"] = "string".into();
        invalid["variables"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|v| v["id"] == "count")
            .unwrap()["initial"] = "many".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_REFERENCE"
        );

        let mut invalid = doc.clone();
        invalid["components"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|c| c["id"] == "merge.two")
            .unwrap()["prototype"] = false.into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PROTOTYPE"
        );

        let mut invalid = doc.clone();
        behavior_mut(&mut invalid, "merge.sequence")["parameters"]["steps"][0]["fromCurrent"] =
            true.into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PROPERTY"
        );

        let mut invalid = doc.clone();
        invalid["assets"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|a| a["id"] == "brand.font")
            .unwrap()["mime"] = "image/webp".into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_ASSET_MIME"
        );

        let mut invalid = doc.clone();
        invalid["assets"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|a| a["id"] == "brand.font")
            .unwrap()["bytes"] = 256_001.into();
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_ASSET"
        );

        let mut invalid = doc.clone();
        invalid["components"].as_array_mut().unwrap().push(serde_json::json!({"id":"runner.fps","label":"FPS","contract":"native.group.v1","sceneId":"scene.play","order":120,"transform":[1,0,0,1,0,0],"parameters":{"width":80,"height":80,"visible":true,"opacity":1,"clip":false},"assetSlots":[],"prototype":false}));
        invalid["gameplay"].as_array_mut().unwrap().push(serde_json::json!({"id":"runner.fps.rules","componentId":"runner.stage","kind":"fps-controller-3d","parameters":{"x":0,"y":1.6,"z":6,"yaw":0,"pitch":0,"moveSpeed":0,"lookSensitivity":0.006}}));
        assert_eq!(
            parse_project(&serde_json::to_vec(&invalid).unwrap())
                .unwrap_err()
                .code,
            "E_NATIVE_PHYSICS"
        );
    }

    #[test]
    fn ingress_rejects_unsafe_documents() {
        for bytes in [
            b"{\"a\":1,\"a\":2}".as_slice(),
            b"{\"a\":1,\"\\u0061\":2}",
            b"null",
            b"9007199254740992",
            b"-9007199254740992",
            b"1e999",
            b"\"\\ud800\"",
            b"[] trailing",
            &[0xff],
        ] {
            assert!(parse_json(bytes).is_err(), "{:?}", bytes);
        }
    }
    #[test]
    fn ingress_limits() {
        assert!(parse_json(&vec![b' '; 1_048_577]).is_err());
        assert!(parse_json(format!("{}0{}", "[".repeat(65), "]".repeat(65)).as_bytes()).is_err());
        assert!(parse_json(format!("[{}]", vec!["0"; 10_000].join(",")).as_bytes()).is_err());
    }
}
