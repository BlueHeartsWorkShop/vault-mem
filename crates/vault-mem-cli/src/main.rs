// vault-mem-mcp: native Rust CLI and stdio MCP server for vault-mem.
// Reads the same <vault>/.vault-mem/search.db created by `@blueheartsworkshop/vault-mem-core`.
//
// Commands:
//   vault-mem-mcp            stdio MCP server (default)
//   vault-mem-mcp mcp        same
//   vault-mem-mcp search <query> [--k N] [--compact] [--json]
//   vault-mem-mcp toc [--filter <keyword>] [--json]
//   vault-mem-mcp note "<title>" [--project general] [--content <text> | --file <path>] [--json]
//   vault-mem-mcp context    SessionStart hook JSON
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{self, BufRead, IsTerminal, Read, Write};
#[cfg(unix)]
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_EMBED_MODEL: &str = "nomic-embed-text";
const DEFAULT_MIN_SIMILARITY: f64 = 0.42;
const QCACHE_MAX: i64 = 500;
const SUPERSEDED_PENALTY: f64 = 0.35;
const MAX_PENDING_REVIEWS_BYTES: u64 = 2 * 1024 * 1024;

fn load_pending_supersede_map(vault_root: &Path) -> HashMap<String, Vec<Value>> {
    let mut map: HashMap<String, Vec<Value>> = HashMap::new();
    let meta_dir = vault_root.join(".vault-mem");
    if let Ok(meta) = std::fs::symlink_metadata(&meta_dir) {
        if !meta.file_type().is_dir() {
            return map;
        }
    } else {
        return map;
    }
    let queue_path = meta_dir.join("pending-reviews.json");
    let Ok(meta) = std::fs::symlink_metadata(&queue_path) else {
        return map;
    };
    if !meta.file_type().is_file() || meta.len() > MAX_PENDING_REVIEWS_BYTES {
        return map;
    }
    let Ok(raw) = std::fs::read_to_string(&queue_path) else {
        return map;
    };
    let Ok(parsed) = serde_json::from_str::<Value>(&raw) else {
        return map;
    };
    let Some(pending) = parsed.get("pending").and_then(Value::as_array) else {
        return map;
    };

    let mut seen: HashMap<String, HashSet<String>> = HashMap::new();
    for entry in pending {
        let Some(obj) = entry.as_object() else {
            continue;
        };
        if obj.get("kind").and_then(Value::as_str) != Some("supersede") {
            continue;
        }
        let old_rel = obj.get("oldRel").and_then(Value::as_str).unwrap_or("").trim();
        let new_rel = obj.get("newRel").and_then(Value::as_str).unwrap_or("").trim();
        if old_rel.is_empty() || new_rel.is_empty() {
            continue;
        }
        if !seen.entry(old_rel.to_string()).or_default().insert(new_rel.to_string()) {
            continue;
        }
        let mut notice = json!({
            "reviewId": obj.get("id").and_then(Value::as_str).unwrap_or(""),
            "newRel": new_rel,
        });
        if let Some(new_title) = obj.get("newTitle").and_then(Value::as_str).map(str::trim) {
            if !new_title.is_empty() {
                notice["newTitle"] = json!(new_title);
            }
        }
        if let Some(conf) = obj.get("confidence").and_then(Value::as_f64).filter(|c| c.is_finite()) {
            notice["confidence"] = json!(conf);
        }
        map.entry(old_rel.to_string()).or_default().push(notice);
    }

    for notices in map.values_mut() {
        notices.sort_by(|a, b| {
            let ca = a.get("confidence").and_then(Value::as_f64).unwrap_or(0.0);
            let cb = b.get("confidence").and_then(Value::as_f64).unwrap_or(0.0);
            cb.total_cmp(&ca).then_with(|| {
                let ra = a.get("newRel").and_then(Value::as_str).unwrap_or("");
                let rb = b.get("newRel").and_then(Value::as_str).unwrap_or("");
                ra.cmp(rb)
            })
        });
    }
    map
}

pub fn normalize_superseded_target(target_ref: &str) -> String {
    let mut result = target_ref.trim();
    if result.len() >= 2
        && ((result.starts_with('"') && result.ends_with('"'))
            || (result.starts_with('\'') && result.ends_with('\'')))
    {
        result = result[1..result.len() - 1].trim();
    }
    if let Some(start) = result.find("[[") {
        let rest = &result[start + 2..];
        if let Some(end) = rest.find("]]") {
            result = &rest[..end];
        }
    }
    if let Some(pos) = result.find('|') {
        result = &result[..pos];
    }
    if let Some(pos) = result.find('#') {
        result = &result[..pos];
    }
    result = result.trim();
    while let Some(stripped) = result.strip_prefix("./").or_else(|| result.strip_prefix('/')) {
        result = stripped;
    }
    result.to_string()
}

fn home_dir() -> PathBuf {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn expand_tilde(p: &str) -> PathBuf {
    if p == "~" {
        return home_dir();
    }
    if let Some(rest) = p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")) {
        return home_dir().join(rest);
    }
    PathBuf::from(p)
}

fn resolve_config_path_from_env(value: Option<std::ffi::OsString>) -> Option<PathBuf> {
    let raw = value.filter(|p| !p.is_empty())?;
    match raw.to_str() {
        Some(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| expand_tilde(trimmed))
        }
        None => Some(PathBuf::from(raw)),
    }
}

fn resolve_config_path() -> PathBuf {
    if let Some(p) = resolve_config_path_from_env(std::env::var_os("VAULT_MEM_CONFIG")) {
        return p;
    }
    let base = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|xdg| !xdg.trim().is_empty())
        .map(|xdg| expand_tilde(xdg.trim()))
        .unwrap_or_else(|| home_dir().join(".config"));
    select_config_path(&base.join("vault-mem"))
}

fn select_config_path(dir: &Path) -> PathBuf {
    ["config.yaml", "config.yml", "config.json"]
        .into_iter()
        .map(|name| dir.join(name))
        .find(|path| {
            path.symlink_metadata()
                .is_ok_and(|meta| meta.is_file() || meta.is_symlink())
        })
        .unwrap_or_else(|| dir.join("config.yaml"))
}

fn parse_config_str(path: &Path, contents: &str) -> Result<Value, String> {
    if contents.trim().is_empty() {
        return Ok(json!({}));
    }
    let parsed = if path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("json")) {
        serde_json::from_str(contents).map_err(|err| err.to_string())
    } else {
        // Count raw markers conservatively before serde_yaml_ng can expand aliases.
        if contents.bytes().filter(|c| matches!(c, b'&' | b'*')).nth(10).is_some() {
            return Err(format!("YAML alias/anchor marker limit exceeded in {}", path.display()));
        }
        serde_yaml_ng::from_str::<serde_yaml_ng::Value>(contents)
            .map_err(|err| err.to_string())
            .and_then(|yaml| serde_json::to_value(yaml).map_err(|err| err.to_string()))
    }
    .map_err(|err| format!("Failed to parse config {}: {err}", path.display()))?;
    match parsed {
        Value::Null => Ok(json!({})),
        Value::Object(_) => Ok(parsed),
        _ => Err(format!("Expected a configuration object at {}", path.display())),
    }
}

const MAX_CONFIG_SIZE: u64 = 1_048_576;

fn read_config_file(path: &Path, required: bool) -> Result<Value, String> {
    let Some(entry) = config_metadata(path)? else {
        return if required {
            Err(format!("Config file does not exist: {}", path.display()))
        } else {
            Ok(json!({}))
        };
    };
    if !entry.is_file() {
        return Err(format!("Config path must be a regular file: {}", path.display()));
    }
    let read_error = |err| format!("Failed to read config {}: {err}", path.display());
    let file = File::open(path).map_err(read_error)?;
    let meta = file.metadata().map_err(read_error)?;
    if !meta.is_file() {
        return Err(format!("Config path must be a regular file: {}", path.display()));
    }
    #[cfg(unix)]
    if meta.dev() != entry.dev() || meta.ino() != entry.ino() {
        return Err(format!("Config path changed while opening: {}", path.display()));
    }
    let too_large = || format!(
        "Config file too large (maximum {MAX_CONFIG_SIZE} bytes): {}", path.display()
    );
    if meta.len() > MAX_CONFIG_SIZE {
        return Err(too_large());
    }
    let mut bytes = Vec::new();
    file.take(MAX_CONFIG_SIZE + 1).read_to_end(&mut bytes).map_err(read_error)?;
    if bytes.len() as u64 > MAX_CONFIG_SIZE {
        return Err(too_large());
    }
    let contents = std::str::from_utf8(&bytes)
        .map_err(|err| format!("Invalid UTF-8 in config {}: {err}", path.display()))?;
    parse_config_str(path, contents)
}

fn config_metadata(path: &Path) -> Result<Option<std::fs::Metadata>, String> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_symlink() => Err(format!("Config path is a symbolic link: {}", path.display())),
        Ok(meta) => Ok(Some(meta)),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(err) => Err(format!("Failed to inspect config {}: {err}", path.display())),
    }
}

fn resolve_vault_override(vault: &Path) -> Result<Option<PathBuf>, String> {
    if !config_metadata(vault)?.is_some_and(|meta| meta.is_dir()) {
        return Ok(None);
    }
    for name in ["vault-mem.yaml", "vault-mem.yml", ".vault-mem/config.yaml"] {
        let path = vault.join(name);
        if name.starts_with(".vault-mem/")
            && !config_metadata(&vault.join(".vault-mem"))?.is_some_and(|meta| meta.is_dir())
        {
            continue;
        }
        if config_metadata(&path)?.is_some_and(|meta| meta.is_file()) {
            return Ok(Some(path));
        }
    }
    Ok(None)
}

fn validate_override_field(section: &str, key: &str, value: &Value) -> Result<(), String> {
    if (section, key) == ("search", "rerank") {
        let fields = value.as_object().ok_or("Invalid vault override value: search.rerank")?;
        for (field, value) in fields {
            validate_override_field("search.rerank", field, value)?;
        }
        return Ok(());
    }
    let integer = |min, max| value.as_f64()
        .is_some_and(|n| n.fract() == 0.0 && (min..=max).contains(&n));
    let safe_max = 9_007_199_254_740_991.0;
    let valid = match (section, key) {
        ("llm" | "embed", "model") => value.is_string(),
        ("llm", "maxTokens" | "timeoutMs") | ("embed", "dimensions" | "timeoutMs")
        | ("pipeline", "maxTurnsPerBatch" | "maxPagesPerSource") => integer(1.0, safe_max),
        ("llm", "temperature") | ("embed", "minSimilarity") => value.as_f64()
            .is_some_and(|n| (0.0..=1.0).contains(&n)),
        ("embed", "enabled")
        | ("ingestors", "claudeCode" | "antigravity" | "codex" | "claudeDesktop" | "redactPii") => value.is_boolean(),
        ("pipeline", "supersedeMode") => matches!(value.as_str(), Some("review" | "auto")),
        ("pipeline", "compileMode") => matches!(value.as_str(), Some("single" | "agent")),
        ("pipeline", "compileMaxSteps") => integer(1.0, 6.0),
        ("pipeline", "nightHour" | "weekHour") => integer(0.0, 23.0),
        ("pipeline", "autoPromoteThreshold" | "autoPromoteCooldownMinutes") => integer(0.0, safe_max),
        ("search", "projectBoost") => value.as_f64()
            .is_some_and(|n| n.is_finite() && (1.0..=3.0).contains(&n)),
        ("search.rerank", "enabled") => value.is_boolean(),
        ("search.rerank", "provider") => matches!(value.as_str(), Some("llm" | "http")),
        ("search.rerank", "model") => value.is_string(),
        ("search.rerank", "topN") => integer(2.0, 50.0),
        ("search.rerank", "timeoutMs") => integer(1.0, safe_max),
        _ => return Err(format!("Disallowed vault override key: {section}.{key}")),
    };
    if !valid {
        return Err(format!("Invalid vault override value: {section}.{key}"));
    }
    Ok(())
}

fn validate_vault_override(local: &serde_json::Map<String, Value>) -> Result<(), String> {
    for (key, value) in local {
        let valid = match key.as_str() {
            "locale" => matches!(value.as_str(), Some("en" | "ko")),
            "tokenizer" => matches!(value.as_str(), Some("auto" | "en" | "latin" | "ko" | "cjk")),
            "llm" | "embed" | "ingestors" | "pipeline" | "search" => {
                let fields = value.as_object()
                    .ok_or_else(|| format!("Vault override section {key} must be an object"))?;
                for (field, value) in fields {
                    validate_override_field(key, field, value)?;
                }
                true
            }
            _ => return Err(format!("Disallowed vault override key: {key}")),
        };
        if !valid {
            return Err(format!("Invalid vault override value: {key}"));
        }
    }
    Ok(())
}

fn merge_vault_config(mut global: Value, vault: &Path) -> Result<Value, String> {
    let Some(path) = resolve_vault_override(vault)? else {
        return Ok(global);
    };
    let Value::Object(local) = read_config_file(&path, true)? else {
        return Err(format!("Expected a vault override object at {}", path.display()));
    };
    validate_vault_override(&local)
        .map_err(|err| format!("Invalid vault override {}: {err}", path.display()))?;
    let base = global.as_object_mut().ok_or("Expected a global configuration object")?;
    for (key, value) in local {
        let search = key == "search";
        let entry = base.entry(key).or_insert(Value::Null);
        match (entry, value) {
            (Value::Object(base), Value::Object(mut local)) if search => {
                if let Some(Value::Object(rerank)) = local.remove("rerank") {
                    let entry = base.entry("rerank").or_insert_with(|| Value::Object(Default::default()));
                    match entry {
                        Value::Object(base) => base.extend(rerank),
                        entry => *entry = Value::Object(rerank),
                    }
                }
                base.extend(local);
            }
            (Value::Object(base), Value::Object(local)) => base.extend(local),
            (entry, value) => *entry = value,
        }
    }
    Ok(global)
}

fn read_config() -> Result<Value, String> {
    let global = read_config_file(&resolve_config_path(), false)?;
    let vault = resolve_vault(&global);
    merge_vault_config(global, &vault)
}

fn resolve_vault(cfg: &Value) -> PathBuf {
    if let Ok(v) = std::env::var("VAULT_MEM_VAULT") {
        if !v.trim().is_empty() {
            return expand_tilde(v.trim());
        }
    }
    if let Some(s) = cfg.get("vault").and_then(|x| x.as_str()) {
        return expand_tilde(s);
    }
    home_dir().join("vault-mem")
}

fn resolve_embed_config(cfg: &Value) -> (bool, bool, String, String, Option<String>, f64) {
    let embed = cfg.get("embed");
    let ollama = embed.and_then(|e| e.get("provider")).and_then(Value::as_str) == Some("ollama");
    let enabled = std::env::var("VAULT_MEM_EMBED_ENABLED")
        .ok()
        .map(|v| matches!(v.trim().to_lowercase().as_str(), "1" | "true" | "yes" | "on"))
        .unwrap_or_else(|| embed.and_then(|e| e.get("enabled")).and_then(|v| v.as_bool()).unwrap_or(false));

    let url = std::env::var("VAULT_MEM_EMBED_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| embed.and_then(|e| e.get("url")).and_then(|v| v.as_str()).map(str::to_string))
        .unwrap_or_else(|| "http://127.0.0.1:11434/v1".into());

    let model = std::env::var("VAULT_MEM_EMBED_MODEL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| embed.and_then(|e| e.get("model")).and_then(|v| v.as_str()).map(str::to_string))
        .unwrap_or_else(|| DEFAULT_EMBED_MODEL.into());

    let api_key = std::env::var("VAULT_MEM_EMBED_API_KEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| embed.and_then(|e| e.get("apiKey")).and_then(|v| v.as_str()).map(str::to_string))
        .or_else(|| {
            embed
                .and_then(|e| e.get("apiKeyEnv"))
                .and_then(|v| v.as_str())
                .and_then(|name| std::env::var(name).ok())
                .filter(|s| !s.trim().is_empty())
        });

    let min_sim = embed
        .and_then(|e| e.get("minSimilarity"))
        .and_then(|v| v.as_f64())
        .unwrap_or(DEFAULT_MIN_SIMILARITY);

    (enabled, ollama, url.trim_end_matches('/').to_string(), model, api_key, min_sim)
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

const KO_ENDINGS: &[&str] = &[
    "으로부터", "에서부터", "이라는", "에서는", "으로는", "에게서", "까지는", "부터는", "에서", "으로",
    "에게", "한테", "까지", "부터", "처럼", "보다", "이나", "이라", "라는", "하는", "했다", "한다",
    "합니다", "입니다", "이다", "은", "는", "이", "가", "을", "를", "에", "로", "와", "과", "의", "도", "만", "랑",
];

fn is_hangul(c: char) -> bool {
    ('\u{AC00}'..='\u{D7A3}').contains(&c)
}

fn is_cjk(c: char) -> bool {
    ('\u{3040}'..='\u{30FF}').contains(&c)
        || ('\u{3400}'..='\u{4DBF}').contains(&c)
        || ('\u{4E00}'..='\u{9FFF}').contains(&c)
}

fn stem_korean(word: &str) -> String {
    if !word.chars().any(is_hangul) {
        return word.to_string();
    }
    let wl = word.chars().count();
    for e in KO_ENDINGS {
        if word.ends_with(e) && wl >= e.chars().count() + 2 {
            return word[..word.len() - e.len()].to_string();
        }
    }
    word.to_string()
}

fn word_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"[\p{L}\p{N}]+").unwrap())
}

fn tokenize(text: &str) -> String {
    let mut out = Vec::new();
    let normalized: String = text.nfc().collect();
    let lower = normalized.to_lowercase();
    for m in word_re().find_iter(&lower) {
        let mut runs: Vec<(u8, String)> = Vec::new();
        for c in m.as_str().chars() {
            let kind = if is_hangul(c) { 1 } else if is_cjk(c) { 2 } else { 0 };
            match runs.last_mut() {
                Some((k, s)) if *k == kind => s.push(c),
                _ => runs.push((kind, c.to_string())),
            }
        }
        for (kind, run) in runs {
            if kind == 1 {
                let s: Vec<char> = stem_korean(&run).chars().collect();
                out.push(format!("k{}", s.iter().collect::<String>()));
                if s.len() == 1 {
                    out.push(format!("u{}", s[0]));
                }
                for i in 0..s.len().saturating_sub(1) {
                    out.push(format!("b{}{}", s[i], s[i + 1]));
                }
            } else if kind == 2 {
                let chars: Vec<char> = run.chars().collect();
                if chars.len() >= 2 {
                    out.push(run.clone());
                } else if chars.len() == 1 {
                    out.push(format!("u{}", chars[0]));
                }
                for i in 0..chars.len().saturating_sub(1) {
                    out.push(format!("c{}{}", chars[i], chars[i + 1]));
                }
            } else if run.encode_utf16().count() > 1 {
                out.push(run);
            }
        }
    }
    out.join(" ")
}

fn query_stop() -> &'static HashSet<String> {
    static S: OnceLock<HashSet<String>> = OnceLock::new();
    S.get_or_init(|| {
        [
            "how", "what", "when", "where", "why", "the", "to", "is", "are", "do",
            "방법", "어떻게", "무엇", "뭐야", "알려", "설명", "하는", "있어", "왜",
        ]
        .iter()
        .flat_map(|w| tokenize(w).split(' ').map(str::to_string).collect::<Vec<_>>())
        .collect()
    })
}

fn norm_query(q: &str) -> String {
    let n: String = q.nfc().collect();
    n.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Collapse whitespace, strip leading markdown prefixes, and truncate by Unicode scalars.
fn compact_snippet(text: &str, max_chars: usize) -> String {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let prefixes = ["# ", "## ", "### ", "#### ", "##### ", "###### ", "- ", "* ", "+ ", "> "];
    let mut current = collapsed.as_str();
    while let Some(rest) = prefixes.iter().find_map(|prefix| current.strip_prefix(prefix)) {
        current = rest;
    }
    if current.chars().count() > max_chars {
        let keep = max_chars.saturating_sub(1).max(1);
        let truncated: String = current.chars().take(keep).collect();
        format!("{}…", truncated.trim_end())
    } else {
        current.to_string()
    }
}

fn to_blob(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

fn from_blob(b: &[u8]) -> Vec<f32> {
    b.chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

fn embed_text(ollama: bool, url: &str, model: &str, api_key: Option<&str>, input: &str) -> Result<Vec<f32>, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into();
    let endpoint = if ollama {
        let base = url.strip_suffix("/v1").or_else(|| url.strip_suffix("/V1")).unwrap_or(url);
        format!("{base}/api/embed")
    } else {
        format!("{url}/embeddings")
    };
    let mut req = agent.post(&endpoint);
    if let Some(key) = api_key.filter(|_| !ollama) {
        req = req.header("Authorization", &format!("Bearer {key}"));
    }
    let mut res = req
        .send_json(json!({ "model": model, "input": [input] }))
        .map_err(|e| format!("embed error: {e}"))?;
    let v: Value = res.body_mut().read_json().map_err(|e| format!("embed parse: {e}"))?;
    let embedding = if ollama {
        v.pointer("/embeddings/0")
    } else {
        v.pointer("/data/0/embedding")
    };
    let arr = embedding
        .and_then(Value::as_array)
        .filter(|arr| !arr.is_empty())
        .ok_or_else(|| "embed: missing embedding array".to_string())?;
    let mut vec: Vec<f32> = arr.iter().map(|x| x.as_f64().unwrap_or(0.0) as f32).collect();
    let norm = vec.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        for x in &mut vec {
            *x /= norm;
        }
    }
    Ok(vec)
}

fn open_db(vault: &Path) -> Result<Connection, String> {
    let vault_meta = std::fs::symlink_metadata(vault)
        .map_err(|e| format!("Cannot inspect vault {}: {e}", vault.display()))?;
    if vault_meta.file_type().is_symlink() {
        return Err(format!("Vault path is a symlink: {}", vault.display()));
    }
    let canonical_vault = vault.canonicalize()
        .map_err(|e| format!("Cannot resolve vault {}: {e}", vault.display()))?;
    if !canonical_vault.is_dir() {
        return Err(format!("Vault path is not a directory: {}", vault.display()));
    }

    let data_dir = vault.join(".vault-mem");
    let dir_meta = std::fs::symlink_metadata(&data_dir)
        .map_err(|e| format!("Cannot inspect vault data directory {}: {e}", data_dir.display()))?;
    if dir_meta.file_type().is_symlink() {
        return Err(format!("Vault data directory is a symlink: {}", data_dir.display()));
    }
    let canonical_dir = data_dir.canonicalize()
        .map_err(|e| format!("Cannot resolve vault data directory {}: {e}", data_dir.display()))?;
    if !canonical_dir.starts_with(&canonical_vault) || !canonical_dir.is_dir() {
        return Err(format!("Vault data directory escapes vault: {}", data_dir.display()));
    }

    let path = data_dir.join("search.db");
    let candidates = [path.clone(), data_dir.join("search.db-wal"), data_dir.join("search.db-shm")];
    for (index, candidate) in candidates.iter().enumerate() {
        match std::fs::symlink_metadata(candidate) {
            Ok(meta) => {
                if meta.file_type().is_symlink() {
                    return Err(format!("Database path is a symlink: {}", candidate.display()));
                }
                let canonical = candidate.canonicalize()
                    .map_err(|e| format!("Cannot resolve database path {}: {e}", candidate.display()))?;
                if !canonical.starts_with(&canonical_vault) {
                    return Err(format!("Database path escapes vault: {}", candidate.display()));
                }
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound && index > 0 => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                return Err("No search index yet. Run `vault-mem index` first.".into());
            }
            Err(err) => return Err(format!("Cannot inspect database path {}: {err}", candidate.display())),
        }
    }
    let db = Connection::open(&path).map_err(|e| e.to_string())?;
    db.busy_timeout(Duration::from_secs(5)).map_err(|e| e.to_string())?;
    Ok(db)
}

#[derive(Default, Clone)]
struct RecencyDecay {
    enabled: bool,
    default_half_life_days: Option<f64>,
    category_half_life_days: HashMap<String, f64>,
    floor: f64,
}

#[derive(Default, Clone)]
struct SearchFilter {
    project: Option<String>,
    category: Option<String>,
    tag: Option<String>,
    since: Option<String>,
    boost_project: Option<String>,
    project_boost: f64,
    recency_decay: Option<RecencyDecay>,
    today: Option<String>,
    compact: bool,
}

#[derive(Default, Clone)]
struct PageMeta {
    project: String,
    category: String,
    tags: Vec<String>,
    updated_at: String,
    valid_until: String,
    review_after: String,
    verified_at: String,
}

fn parse_iso_date_parts(s: &str) -> Option<(i32, u32, u32, String)> {
    let trimmed = s.trim();
    if trimmed.len() < 10 {
        return None;
    }
    let prefix = &trimmed[..10];
    let bytes = prefix.as_bytes();
    if bytes[4] != b'-'
        || bytes[7] != b'-'
        || !bytes
            .iter()
            .enumerate()
            .all(|(i, &b)| i == 4 || i == 7 || b.is_ascii_digit())
    {
        return None;
    }
    let y: i32 = prefix[0..4].parse().ok()?;
    let m: u32 = prefix[5..7].parse().ok()?;
    let d: u32 = prefix[8..10].parse().ok()?;
    if !(1..=12).contains(&m) || d == 0 {
        return None;
    }
    let is_leap = (y % 4 == 0 && y % 100 != 0) || (y % 400 == 0);
    let max_d = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if is_leap => 29,
        2 => 28,
        _ => return None,
    };
    if d > max_d {
        return None;
    }
    Some((y, m, d, prefix.to_string()))
}

// Howard Hinnant's civil-from-days / days-from-civil algorithms (UTC epoch days).
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = i64::from(y) - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let m = i64::from(m);
    let d = i64::from(d);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn diff_iso_days(from: &str, to: &str) -> Option<i64> {
    let (fy, fm, fd, _) = parse_iso_date_parts(from)?;
    let (ty, tm, td, _) = parse_iso_date_parts(to)?;
    Some(days_from_civil(ty, tm, td) - days_from_civil(fy, fm, fd))
}

fn today_iso_utc() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64;
    let z = secs.div_euclid(86_400) + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let y = y + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

fn resolve_recency_decay(cfg: &Value) -> Option<RecencyDecay> {
    let node = cfg.pointer("/search/recencyDecay")?;
    let enabled = node.get("enabled").and_then(Value::as_bool).unwrap_or(false);
    if !enabled {
        return None;
    }
    let default_half_life_days = node
        .get("defaultHalfLifeDays")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n > 0.0);
    let mut category_half_life_days = HashMap::new();
    if let Some(map) = node.get("categoryHalfLifeDays").and_then(Value::as_object) {
        for (k, v) in map {
            if let Some(n) = v.as_f64().filter(|n| n.is_finite() && *n > 0.0) {
                category_half_life_days.insert(k.trim().to_lowercase(), n);
            }
        }
    } else {
        category_half_life_days.insert("decisions".into(), 180.0);
        category_half_life_days.insert("projects".into(), 90.0);
        category_half_life_days.insert("queries".into(), 60.0);
        category_half_life_days.insert("howto".into(), 365.0);
    }
    let floor = node
        .get("floor")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite())
        .unwrap_or(0.5)
        .clamp(0.1, 1.0);
    Some(RecencyDecay {
        enabled: true,
        default_half_life_days,
        category_half_life_days,
        floor,
    })
}

fn compute_recency_multiplier(
    meta: Option<&PageMeta>,
    decay: Option<&RecencyDecay>,
    today: &str,
) -> f64 {
    let Some(decay) = decay.filter(|d| d.enabled) else {
        return 1.0;
    };
    let Some(meta) = meta else {
        return 1.0;
    };
    let cat_key = meta.category.trim().to_lowercase();
    let half_life = decay
        .category_half_life_days
        .get(&cat_key)
        .copied()
        .or(decay.default_half_life_days);
    let Some(half_life) = half_life.filter(|n| n.is_finite() && *n > 0.0) else {
        return 1.0;
    };
    let freshness = match (meta.verified_at.as_str(), meta.updated_at.as_str()) {
        (v, u) if !v.is_empty() && !u.is_empty() => if v >= u { v } else { u },
        (v, _) if !v.is_empty() => v,
        (_, u) if !u.is_empty() => u,
        _ => return 1.0,
    };
    let Some(diff) = diff_iso_days(freshness, today) else {
        return 1.0;
    };
    let age_days = (diff.max(0)) as f64;
    let floor = decay.floor.clamp(0.1, 1.0);
    let mult = floor + (1.0 - floor) * 0.5_f64.powf(age_days / half_life);
    if mult.is_finite() { mult } else { 1.0 }
}

fn is_page_expired(meta: &PageMeta, today: &str) -> bool {
    if meta.valid_until.is_empty() {
        return false;
    }
    let Some((_, _, _, vu)) = parse_iso_date_parts(&meta.valid_until) else {
        return false;
    };
    let Some((_, _, _, td)) = parse_iso_date_parts(today) else {
        return false;
    };
    if td <= vu {
        return false;
    }
    if let Some((_, _, _, va)) = parse_iso_date_parts(&meta.verified_at) {
        if va > vu {
            return false;
        }
    }
    true
}

fn is_valid_iso_date(s: &str) -> bool {
    let bytes = s.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes
            .iter()
            .enumerate()
            .all(|(i, &b)| i == 4 || i == 7 || b.is_ascii_digit())
}

fn detect_current_project() -> Option<String> {
    let mut dir = std::env::current_dir().ok()?;
    loop {
        if dir.join(".git").exists() {
            return dir.file_name().and_then(|n| n.to_str()).map(str::to_string);
        }
        if !dir.pop() {
            break;
        }
    }
    None
}

fn resolve_project_boost(cfg: &Value) -> f64 {
    cfg.pointer("/search/projectBoost")
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && (1.0..=3.0).contains(n))
        .unwrap_or(1.2)
}

fn load_page_meta_map(db: &Connection) -> HashMap<String, PageMeta> {
    let mut map = HashMap::new();
    let Ok(mut stmt) = db.prepare("PRAGMA table_info(pages)") else {
        return map;
    };
    let columns: Vec<String> = match stmt.query_map([], |row| row.get::<_, String>(1)) {
        Ok(rows) => rows.filter_map(Result::ok).collect(),
        Err(_) => return map,
    };
    let has_col = |name: &str| columns.iter().any(|c| c.eq_ignore_ascii_case(name));
    if !has_col("project") || !has_col("category") || !has_col("tags") || !has_col("updated_at") {
        return map;
    }
    let has_temporal = has_col("valid_until") && has_col("review_after") && has_col("verified_at");
    let sql = if has_temporal {
        "SELECT rel, project, category, tags, updated_at, valid_until, review_after, verified_at FROM pages"
    } else {
        "SELECT rel, project, category, tags, updated_at, '', '', '' FROM pages"
    };
    let Ok(mut stmt) = db.prepare(sql) else {
        return map;
    };
    let Ok(rows) = stmt.query_map([], |row| {
        Ok((
            row.get::<_, String>(0)?,
            row.get::<_, Option<String>>(1).ok().flatten().unwrap_or_default(),
            row.get::<_, Option<String>>(2).ok().flatten().unwrap_or_default(),
            row.get::<_, Option<String>>(3).ok().flatten().unwrap_or_default(),
            row.get::<_, Option<String>>(4).ok().flatten().unwrap_or_default(),
            row.get::<_, Option<String>>(5).ok().flatten().unwrap_or_default(),
            row.get::<_, Option<String>>(6).ok().flatten().unwrap_or_default(),
            row.get::<_, Option<String>>(7).ok().flatten().unwrap_or_default(),
        ))
    }) else {
        return map;
    };
    for (rel, project, category, tags_raw, updated_at, valid_until, review_after, verified_at) in
        rows.filter_map(Result::ok)
    {
        let mut tags = Vec::new();
        if let Ok(Value::Array(arr)) = serde_json::from_str::<Value>(&tags_raw) {
            for v in arr {
                if let Some(s) = v.as_str() {
                    let t = s.trim().to_lowercase();
                    if !t.is_empty() && !tags.contains(&t) {
                        tags.push(t);
                    }
                }
            }
        }
        let updated: String = updated_at.chars().take(10).collect();
        let norm_date = |s: &str| parse_iso_date_parts(s).map(|(_, _, _, iso)| iso).unwrap_or_default();
        map.insert(
            rel,
            PageMeta {
                project: project.trim().to_string(),
                category: category.trim().to_string(),
                tags,
                updated_at: updated,
                valid_until: norm_date(&valid_until),
                review_after: norm_date(&review_after),
                verified_at: norm_date(&verified_at),
            },
        );
    }
    map
}

fn matches_project(rel: &str, meta: Option<&PageMeta>, target_lower: &str) -> bool {
    if target_lower.is_empty() {
        return false;
    }
    if meta.is_some_and(|m| m.project.eq_ignore_ascii_case(target_lower)) {
        return true;
    }
    if meta.is_some_and(|m| m.tags.iter().any(|t| t == target_lower)) {
        return true;
    }
    let file = rel.rsplit('/').next().unwrap_or(rel);
    let base = file.strip_suffix(".md").unwrap_or(file).to_lowercase();
    if let Some(target_len) = Some(target_lower.len()).filter(|&n| n > 0) {
        let bytes = base.as_bytes();
        let mut start = 0;
        while let Some(pos) = base[start..].find(target_lower) {
            let abs = start + pos;
            let before_ok = abs == 0 || matches!(bytes[abs - 1], b'-' | b'_');
            let end = abs + target_len;
            let after_ok = end == bytes.len() || matches!(bytes[end], b'-' | b'_');
            if before_ok && after_ok {
                return true;
            }
            start = abs + base[abs..].chars().next().map_or(1, char::len_utf8);
            if start >= base.len() {
                break;
            }
        }
    }
    false
}

fn attach_page_meta(item: &mut Value, rel: &str, meta_map: &HashMap<String, PageMeta>, today: &str) {
    let Some(meta) = meta_map.get(rel) else {
        return;
    };
    if !meta.project.is_empty() {
        item["project"] = json!(meta.project);
    }
    if !meta.category.is_empty() {
        item["category"] = json!(meta.category);
    }
    if !meta.tags.is_empty() {
        item["tags"] = json!(meta.tags);
    }
    if !meta.updated_at.is_empty() {
        item["updatedAt"] = json!(meta.updated_at);
    }
    if !meta.valid_until.is_empty() {
        item["validUntil"] = json!(meta.valid_until);
    }
    if !meta.review_after.is_empty() {
        item["reviewAfter"] = json!(meta.review_after);
    }
    if !meta.verified_at.is_empty() {
        item["verifiedAt"] = json!(meta.verified_at);
    }
    if is_page_expired(meta, today) {
        item["expired"] = json!(true);
    }
}

fn run_search(
    vault: &Path,
    cfg: &Value,
    query: &str,
    k: usize,
    include_superseded: bool,
    filter: &SearchFilter,
) -> Result<Value, String> {
    let project_filter = filter.project.as_deref().map(str::trim).unwrap_or("").to_lowercase();
    let category_filter = filter.category.as_deref().map(str::trim).unwrap_or("").to_lowercase();
    let tag_filter = filter.tag.as_deref().map(str::trim).unwrap_or("").to_lowercase();
    let since_filter = filter.since.as_deref().map(str::trim).unwrap_or("");
    if !since_filter.is_empty() && !is_valid_iso_date(since_filter) {
        return Err("since must be in YYYY-MM-DD format.".into());
    }
    let has_hard_filter = !project_filter.is_empty()
        || !category_filter.is_empty()
        || !tag_filter.is_empty()
        || !since_filter.is_empty();
    let boost_project_raw = filter.boost_project.as_deref().map(str::trim).unwrap_or("");
    let apply_boost = project_filter.is_empty()
        && !boost_project_raw.is_empty()
        && filter.project_boost.is_finite()
        && filter.project_boost > 1.0;
    let boost_lower = boost_project_raw.to_lowercase();

    let db = open_db(vault)?;
    let page_meta_map = load_page_meta_map(&db);
    let allowed_rels: Option<HashSet<String>> = if has_hard_filter {
        let mut set = HashSet::new();
        for (rel, meta) in &page_meta_map {
            if !project_filter.is_empty() && !matches_project(rel, Some(meta), &project_filter) {
                continue;
            }
            if !category_filter.is_empty() && meta.category.to_lowercase() != category_filter {
                continue;
            }
            if !tag_filter.is_empty() && !meta.tags.iter().any(|t| t == &tag_filter) {
                continue;
            }
            if !since_filter.is_empty()
                && (meta.updated_at.is_empty() || meta.updated_at.as_str() < since_filter)
            {
                continue;
            }
            set.insert(rel.clone());
        }
        Some(set)
    } else {
        None
    };

    let (embed_enabled, ollama, embed_url, embed_model, api_key, min_sim) = resolve_embed_config(cfg);

    let mut ranked: HashMap<i64, f64> = HashMap::new();
    let mut add_rank = |ids: &[i64]| {
        for (i, id) in ids.iter().enumerate() {
            *ranked.entry(*id).or_insert(0.0) += 1.0 / (60.0 + i as f64 + 1.0);
        }
    };

    let stop = query_stop();
    let qt: Vec<String> = tokenize(query)
        .split(' ')
        .filter(|s| !s.is_empty() && !stop.contains(*s))
        .map(str::to_string)
        .collect::<HashSet<_>>()
        .into_iter()
        .collect();

    let mut keyword_hits = 0usize;
    if !qt.is_empty() && allowed_rels.as_ref().is_none_or(|s| !s.is_empty()) {
        let fts_query = qt
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" OR ");
        let ids: Vec<i64> = if let Some(allowed) = &allowed_rels {
            let mut stmt = db
                .prepare("SELECT f.rowid, c.rel FROM fts f JOIN chunks c ON c.id = f.rowid WHERE fts MATCH ? ORDER BY bm25(fts) LIMIT 500")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![fts_query], |row| {
                    Ok((row.get::<_, i64>(0)?, row.get::<_, Option<String>>(1)?.unwrap_or_default()))
                })
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok)
                .filter(|(_, rel)| allowed.contains(rel))
                .take(30)
                .map(|(id, _)| id)
                .collect()
        } else {
            let mut stmt = db
                .prepare("SELECT rowid FROM fts WHERE fts MATCH ? ORDER BY bm25(fts) LIMIT 30")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![fts_query], |row| row.get(0))
                .map_err(|e| e.to_string())?;
            rows.filter_map(Result::ok).collect()
        };
        keyword_hits = ids.len();
        add_rank(&ids);
    }

    let mut vector_used = false;
    let mut vector_error: Option<String> = None;
    let mut sims: HashMap<i64, f64> = HashMap::new();
    let mut best_sim = 0.0_f64;

    if embed_enabled && allowed_rels.as_ref().is_none_or(|s| !s.is_empty()) {
        let mut stmt = db
            .prepare("SELECT id, rel, vec FROM chunks WHERE vec IS NOT NULL AND (model IS NULL OR model = '' OR model = ?)")
            .map_err(|e| e.to_string())?;
        let rows: Vec<(i64, Vec<u8>)> = stmt
            .query_map(params![embed_model], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    r.get::<_, Vec<u8>>(2)?,
                ))
            })
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .filter(|(_, rel, _)| allowed_rels.as_ref().is_none_or(|a| a.contains(rel)))
            .map(|(id, _, blob)| (id, blob))
            .collect();
        if !rows.is_empty() {
            let key = norm_query(query);
            let cached: Option<Vec<u8>> = db
                .query_row(
                    "SELECT vec FROM qcache WHERE model = ? AND query = ?",
                    params![embed_model, key],
                    |r| r.get(0),
                )
                .optional()
                .map_err(|e| e.to_string())?;

            let q_res = match cached {
                Some(b) => Ok(from_blob(&b)),
                None => embed_text(ollama, &embed_url, &embed_model, api_key.as_deref(), &key).map(|v| {
                    let _ = db.execute(
                        "INSERT OR REPLACE INTO qcache (model, query, vec, at) VALUES (?, ?, ?, ?)",
                        params![embed_model, key, to_blob(&v), now_ms()],
                    );
                    let _ = db.execute(
                        "DELETE FROM qcache WHERE rowid NOT IN (SELECT rowid FROM qcache ORDER BY at DESC LIMIT ?)",
                        params![QCACHE_MAX],
                    );
                    v
                }),
            };

            match q_res {
                Ok(qv) => {
                    let mut scored: Vec<(i64, f64)> = rows
                        .into_iter()
                        .filter_map(|(id, blob)| {
                            let v = from_blob(&blob);
                            if v.len() != qv.len() || v.is_empty() {
                                return None;
                            }
                            let mut dot = 0.0;
                            let mut v_norm = 0.0;
                            let mut q_norm = 0.0;
                            for (&a, &b) in v.iter().zip(&qv) {
                                let (a, b) = (f64::from(a), f64::from(b));
                                dot += a * b;
                                v_norm += a * a;
                                q_norm += b * b;
                            }
                            let norm = (v_norm * q_norm).sqrt();
                            let sim = if norm == 0.0 { 0.0 } else { dot / norm };
                            best_sim = best_sim.max(sim);
                            (sim >= min_sim).then_some((id, sim))
                        })
                        .collect();
                    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
                    for (id, s) in &scored {
                        sims.insert(*id, *s);
                    }
                    let top_ids: Vec<i64> = scored.iter().take(30).map(|(id, _)| *id).collect();
                    add_rank(&top_ids);
                    vector_used = true;
                }
                Err(e) => vector_error = Some(e),
            }
        }
    }

    let today = filter
        .today
        .as_deref()
        .and_then(parse_iso_date_parts)
        .map(|(_, _, _, iso)| iso)
        .unwrap_or_else(today_iso_utc);
    for (id, score) in ranked.iter_mut() {
        let (rel, status) = db
            .query_row("SELECT rel, status FROM chunks WHERE id = ?", params![*id], |r| {
                Ok((
                    r.get::<_, Option<String>>(0)?.unwrap_or_default(),
                    r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                ))
            })
            .optional()
            .map_err(|e| e.to_string())?
            .unwrap_or_default();
        if matches!(status.trim().to_ascii_lowercase().as_str(), "superseded" | "deprecated") {
            *score *= SUPERSEDED_PENALTY;
        }
        let meta = page_meta_map.get(&rel);
        if apply_boost && matches_project(&rel, meta, &boost_lower) {
            *score *= filter.project_boost;
        }
        *score *= compute_recency_multiplier(meta, filter.recency_decay.as_ref(), &today);
    }

    let mut sorted: Vec<(i64, f64)> = ranked.into_iter().collect();
    sorted.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

    let candidate_limit = (k * 2).max(16);
    let mut rows = Vec::new();
    let mut seen_rels: HashSet<String> = HashSet::new();
    for (id, score) in sorted.into_iter().take(candidate_limit) {
        let row = db
            .query_row(
                "SELECT rel, title, heading, text, status, superseded_by FROM chunks WHERE id = ?",
                params![id],
                |r| {
                    let text = |index| r.get::<_, Option<String>>(index).map(Option::unwrap_or_default);
                    Ok((text(0)?, text(1)?, text(2)?, text(3)?, text(4)?, text(5)?))
                },
            )
            .optional()
            .map_err(|e| e.to_string())?;
        if let Some((rel, title, heading, text, status, superseded_by)) = row {
            seen_rels.insert(rel.clone());
            rows.push((id, score, rel, title, heading, text, status, superseded_by));
        }
    }

    let pending_map = load_pending_supersede_map(vault);
    let mut results = Vec::new();
    for (id, score, rel, title, heading, text, status, superseded_by) in rows {
        let is_stale = matches!(status.trim().to_ascii_lowercase().as_str(), "superseded" | "deprecated");
        if is_stale && !superseded_by.trim().is_empty() && results.len() < candidate_limit {
            let cleaned = normalize_superseded_target(&superseded_by);
            if !cleaned.is_empty() {
                let with_md = if cleaned.ends_with(".md") {
                    cleaned.clone()
                } else {
                    format!("{cleaned}.md")
                };
                let base = with_md.rsplit('/').next().unwrap_or(&with_md);
                let escaped_base = base
                    .replace('\\', "\\\\")
                    .replace('%', "\\%")
                    .replace('_', "\\_");
                let like_pat = format!("%/{escaped_base}");
                let wiki_pref = format!("wiki/{with_md}");
                let rep = db
                    .query_row(
                        "SELECT rel, title, heading, text, status, superseded_by FROM chunks \
                         WHERE lower(coalesce(status, 'active')) NOT IN ('superseded', 'deprecated') \
                           AND (rel = ?1 OR rel = ?2 OR rel = ?3 OR rel LIKE ?4 ESCAPE '\\') \
                         ORDER BY CASE \
                           WHEN rel = ?1 THEN 0 \
                           WHEN rel = ?2 THEN 1 \
                           WHEN rel = ?3 THEN 2 \
                           ELSE 3 \
                         END, id ASC LIMIT 1",
                        params![cleaned, with_md, wiki_pref, like_pat],
                        |r| {
                            let t = |idx| r.get::<_, Option<String>>(idx).map(Option::unwrap_or_default);
                            Ok((t(0)?, t(1)?, t(2)?, t(3)?, t(4)?, t(5)?))
                        },
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                if let Some((r_rel, r_title, r_heading, r_text, _r_status, _r_sup)) = rep {
                    if !r_rel.is_empty() && seen_rels.insert(r_rel.clone()) {
                        let rep_score = ((score + 0.0001) * 10000.0).round() / 10000.0;
                        let mut rep_item = json!({
                            "rel": r_rel,
                            "title": r_title,
                            "heading": r_heading,
                            "text": if filter.compact { "" } else { r_text.as_str() },
                            "score": rep_score,
                            "followedFrom": rel,
                        });
                        if filter.compact {
                            rep_item["snippet"] = json!(compact_snippet(&r_text, 100));
                        }
                        attach_page_meta(&mut rep_item, &r_rel, &page_meta_map, &today);
                        if let Some(notices) = pending_map.get(&r_rel) {
                            if !notices.is_empty() {
                                rep_item["pendingSupersede"] = json!(notices);
                            }
                        }
                        results.push(rep_item);
                    }
                }
            }
        }
        if is_stale && !include_superseded {
            continue;
        }
        let mut item = json!({
            "rel": rel,
            "title": title,
            "heading": heading,
            "text": if filter.compact { "" } else { text.as_str() },
            "score": (score * 10000.0).round() / 10000.0,
        });
        if filter.compact {
            item["snippet"] = json!(compact_snippet(&text, 100));
        }
        attach_page_meta(&mut item, &rel, &page_meta_map, &today);
        if let Some(sim) = sims.get(&id) {
            item["similarity"] = json!((sim * 1000.0).round() / 1000.0);
        }
        if status != "active" && !status.is_empty() {
            item["status"] = json!(status);
        }
        if !superseded_by.is_empty() {
            item["supersededBy"] = json!(superseded_by);
        }
        if !is_stale {
            if let Some(notices) = pending_map.get(&rel) {
                if !notices.is_empty() {
                    item["pendingSupersede"] = json!(notices);
                }
            }
        }
        results.push(item);
    }
    results.truncate(k);

    let weak = keyword_hits == 0 && sims.is_empty();

    let mut out = json!({
        "mode": if vector_used { "hybrid" } else { "keyword" },
        "keywordHits": keyword_hits,
        "bestSimilarity": vector_used.then(|| (best_sim * 1000.0).round() / 1000.0),
        "weak": weak,
        "results": results,
    });
    if filter.compact {
        out["compact"] = json!(true);
    }
    if apply_boost {
        out["boostedProject"] = json!(boost_project_raw);
    }
    if let Some(err) = vector_error {
        out["vectorError"] = json!(err);
    }
    Ok(out)
}

/// Reads a file under `root` (already canonical). Missing files, non-regular
/// files and symlinks that resolve outside the vault all yield `None`.
fn read_vault_file(root: &Path, name: &str) -> Option<String> {
    let target = root.join(name).canonicalize().ok()?;
    if !target.starts_with(root) || !target.is_file() {
        return None;
    }
    let bytes = std::fs::read(target).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn read_toc(vault: &Path, filter: &str) -> Value {
    let root = vault.canonicalize().ok();
    let read = |name| root.as_deref().and_then(|root| read_vault_file(root, name));
    let index = read("index.md");
    let recent = read("recent-mem.md");
    let (index_exists, recent_exists) = (index.is_some(), recent.is_some());

    let q = filter.trim().to_lowercase();
    let mut index = index.unwrap_or_else(|| "(index.md missing)".into());
    if index_exists && !q.is_empty() {
        index = index
            .lines()
            .filter(|line| line.starts_with("## ") || line.to_lowercase().contains(&q))
            .collect::<Vec<_>>()
            .join("\n");
    }
    let recent = recent
        .map(|text| text.lines().take(35).collect::<Vec<_>>().join("\n"))
        .unwrap_or_default();
    let text = format!("{}\n\n---\n\n{}", index.trim(), recent.trim())
        .trim()
        .to_string();

    json!({
        "filter": q,
        "indexExists": index_exists,
        "recentExists": recent_exists,
        "index": index,
        "recent": recent,
        "text": text,
    })
}

fn redact(input: &str) -> String {
    static RULES: OnceLock<Vec<(Regex, &'static str)>> = OnceLock::new();
    let rules = RULES.get_or_init(|| {
        [
            (
                r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\z)",
                "[REDACTED]",
            ),
            (r"(?i)(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/=-]+", "${1}[REDACTED]"),
            // The length floor keeps prose such as "bearer of" intact.
            (r"(?i)\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}", "${1}[REDACTED]"),
            (r"([A-Za-z][A-Za-z0-9+.-]*://)[^/\s:@]*:[^/\s]+@", "${1}[REDACTED]@"),
            (r"\beyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+", "[REDACTED]"),
            (r"\bsk-[A-Za-z0-9_-]{8,}", "[REDACTED]"),
            (r"\bgh[pousr]_[A-Za-z0-9]{10,}", "[REDACTED]"),
            (r"\bgithub_pat_[A-Za-z0-9_]{10,}", "[REDACTED]"),
            (r"\bnpm_[A-Za-z0-9]{36,}", "[REDACTED]"),
            (r"\bAIza[0-9A-Za-z_-]{10,}", "[REDACTED]"),
            (r"\bxox[baprs]-[0-9A-Za-z-]+", "[REDACTED]"),
            (r"\b(?:AKIA|ASIA)[0-9A-Z]{16}", "[REDACTED]"),
        ]
        .into_iter()
        .map(|(pattern, replacement)| (Regex::new(pattern).unwrap(), replacement))
        .collect()
    });
    rules.iter().fold(input.to_string(), |text, (re, replacement)| {
        re.replace_all(&text, *replacement).into_owned()
    })
}

fn slugify(title: &str) -> String {
    let lower = title.nfc().collect::<String>().to_lowercase();
    let joined = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    let mut slug = String::new();
    // The byte bound keeps "YYYY-MM-DD-<slug>.md" within 255-byte filename limits.
    for c in joined.chars().take(64) {
        if slug.len() + c.len_utf8() > 200 {
            break;
        }
        slug.push(c);
    }
    let slug = slug.trim_matches('-');
    if slug.is_empty() {
        "note".into()
    } else {
        slug.into()
    }
}

/// Days since 1970-01-01 to a proleptic Gregorian (year, month, day).
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    (yoe + era * 400 + i64::from(month <= 2), month, day)
}

fn today_utc() -> String {
    let (y, m, d) = civil_from_days(now_ms().div_euclid(86_400_000));
    format!("{y:04}-{m:02}-{d:02}")
}

/// Returns the canonical vault root and `<root>/raw/remote`, creating missing
/// directories one level at a time so that no symlink is ever followed.
fn ensure_note_dir(vault: &Path) -> Result<PathBuf, String> {
    let fail = |path: &Path, err: io::Error| format!("Cannot prepare {}: {err}", path.display());
    let check_dir = |path: &Path| -> Result<(), String> {
        let meta = std::fs::symlink_metadata(path).map_err(|e| fail(path, e))?;
        if meta.file_type().is_symlink() {
            return Err(format!("Refusing symlinked directory: {}", path.display()));
        }
        if !meta.is_dir() {
            return Err(format!("Not a directory: {}", path.display()));
        }
        Ok(())
    };

    // `symlink_metadata` first: `create_dir_all` would follow a symlinked vault.
    if std::fs::symlink_metadata(vault).is_err() {
        std::fs::create_dir_all(vault).map_err(|e| fail(vault, e))?;
    }
    check_dir(vault)?;
    let root = vault.canonicalize().map_err(|e| fail(vault, e))?;

    let mut dir = root.clone();
    for part in ["raw", "remote"] {
        dir.push(part);
        match std::fs::create_dir(&dir) {
            Err(err) if err.kind() != io::ErrorKind::AlreadyExists => return Err(fail(&dir, err)),
            _ => check_dir(&dir)?,
        }
    }
    let canonical = dir.canonicalize().map_err(|e| fail(&dir, e))?;
    if !canonical.starts_with(&root) {
        return Err(format!("Note directory escapes vault: {}", dir.display()));
    }
    Ok(canonical)
}

fn save_note(vault: &Path, title: &str, project: &str, content: &str) -> Result<Value, String> {
    let clean_title = redact(title).trim().to_string();
    let clean_project = redact(project).trim().to_string();
    let clean_body = redact(content).trim().to_string();
    if clean_title.is_empty() || clean_body.is_empty() {
        return Err("A note requires a non-empty title and content".into());
    }

    let day = today_utc();
    let name = format!("{day}-{}.md", slugify(&clean_title));
    let rel = format!("raw/remote/{name}");
    let path = ensure_note_dir(vault)?.join(name);
    let fail = |err: io::Error| format!("Cannot write note {}: {err}", path.display());

    // `create_new` fails on any existing entry, including a dangling symlink.
    let (mut file, appended) = match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(file) => (file, false),
        Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {
            let entry = std::fs::symlink_metadata(&path).map_err(fail)?;
            if !entry.is_file() {
                return Err(format!("Note path must be a regular file: {}", path.display()));
            }
            let file = std::fs::OpenOptions::new().append(true).open(&path).map_err(fail)?;
            #[cfg(unix)]
            {
                let meta = file.metadata().map_err(fail)?;
                if meta.dev() != entry.dev() || meta.ino() != entry.ino() {
                    return Err(format!("Note path changed while opening: {}", path.display()));
                }
            }
            (file, true)
        }
        Err(err) => return Err(fail(err)),
    };

    let data = if appended {
        format!("\n{clean_body}\n")
    } else {
        // JSON strings are valid YAML scalars, so user text cannot add keys.
        format!(
            "---\ntitle: {}\nproject: {}\ndate: {day}\nsource: vault_note\n---\n\n{clean_body}\n",
            json!(clean_title),
            json!(clean_project),
        )
    };
    file.write_all(data.as_bytes()).map_err(fail)?;

    Ok(json!({
        "rel": rel,
        "path": path.to_string_lossy(),
        "appended": appended,
        "title": clean_title,
        "project": clean_project,
        "date": day,
    }))
}

fn call_tool(vault: &Path, cfg: &Value, req: &Value) -> Result<String, String> {
    let arg = |name: &str| req.pointer("/params/arguments").and_then(|a| a.get(name));
    let text = |name: &str| arg(name).and_then(Value::as_str).unwrap_or_default();
    let pretty = |value: Value| serde_json::to_string_pretty(&value).map_err(|e| e.to_string());

    match req.pointer("/params/name").and_then(Value::as_str) {
        Some("vault_search") => {
            let query = text("query").trim();
            if query.is_empty() {
                return Err("vault_search requires a non-empty query".into());
            }
            let k = arg("k")
                .and_then(Value::as_f64)
                .map_or(5, |k| k.clamp(1.0, 20.0) as usize);
            let include_superseded = arg("includeSuperseded").and_then(Value::as_bool).unwrap_or(true);
            let compact = arg("compact").and_then(Value::as_bool).unwrap_or(false);
            let opt_str = |name: &str| {
                arg(name)
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string)
            };
            let project = opt_str("project");
            let boost_project = if project.is_none() { detect_current_project() } else { None };
            let filter = SearchFilter {
                project,
                category: opt_str("category"),
                tag: opt_str("tag"),
                since: opt_str("since"),
                boost_project,
                project_boost: resolve_project_boost(cfg),
                recency_decay: resolve_recency_decay(cfg),
                today: None,
                compact,
            };
            run_search(vault, cfg, query, k, include_superseded, &filter).and_then(pretty)
        }
        Some("vault_index") => Ok(read_toc(vault, text("filter"))["text"]
            .as_str()
            .unwrap_or_default()
            .to_string()),
        Some("vault_note") => {
            let project = arg("project").and_then(Value::as_str).unwrap_or("general");
            save_note(vault, text("title"), project, text("content")).and_then(pretty)
        }
        _ => Err("Unknown tool".into()),
    }
}

fn handle_mcp(vault: &Path, cfg: &Value) {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines().map_while(Result::ok) {
        let req = match serde_json::from_str::<Value>(&line) {
            Ok(req) => req,
            Err(_) => {
                let resp = json!({
                    "jsonrpc": "2.0", "id": null,
                    "error": { "code": -32700, "message": "Parse error" }
                });
                let _ = writeln!(stdout, "{resp}");
                let _ = stdout.flush();
                continue;
            }
        };
        let Some(id) = req.get("id") else {
            continue;
        };
        let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");
        let resp = match method {
            "initialize" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": req.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or("2024-11-05"),
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "vault-mem-mcp", "version": VERSION }
                }
            }),
            "ping" => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            "tools/list" => json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "tools": [
                        {
                            "name": "vault_search",
                            "description": "Search the vault-mem knowledge base using hybrid vector + FTS5 search.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "query": { "type": "string" },
                                    "k": { "type": "integer", "minimum": 1, "maximum": 20 },
                                    "includeSuperseded": { "type": "boolean" },
                                    "compact": { "type": "boolean", "description": "Return compact index-only entries (~50 tokens/result, omitting full chunk text) for progressive disclosure." },
                                    "project": { "type": "string" },
                                    "category": { "type": "string" },
                                    "tag": { "type": "string" },
                                    "since": { "type": "string" }
                                },
                                "required": ["query"]
                            }
                        },
                        {
                            "name": "vault_index",
                            "description": "Read index.md (optionally filtered by keyword) and recent-mem.md.",
                            "inputSchema": {
                                "type": "object",
                                "properties": { "filter": { "type": "string" } }
                            }
                        },
                        {
                            "name": "vault_note",
                            "description": "Save an architectural decision, root-cause fix, or setup note into raw/remote/ (secrets automatically redacted).",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "title": { "type": "string", "minLength": 1 },
                                    "project": { "type": "string" },
                                    "content": { "type": "string", "minLength": 1 }
                                },
                                "required": ["title", "content"]
                            }
                        }
                    ]
                }
            }),
            "tools/call" => match call_tool(vault, cfg, &req) {
                Ok(text) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "content": [{ "type": "text", "text": text }] }
                }),
                Err(err) => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "isError": true, "content": [{ "type": "text", "text": err }] }
                }),
            },
            _ => json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32601, "message": format!("Method not found: {method}") }
            }),
        };
        let _ = writeln!(stdout, "{}", resp);
        let _ = stdout.flush();
    }
}

fn handle_mcp_config_error(err: &str) {
    let stdin = io::stdin();
    let mut stdout = io::stdout();
    for line in stdin.lock().lines().map_while(Result::ok) {
        let req = serde_json::from_str::<Value>(&line).unwrap_or(Value::Null);
        if let Some(id) = req.get("id") {
            let resp = json!({
                "jsonrpc": "2.0",
                "id": id,
                "error": { "code": -32603, "message": err }
            });
            let _ = writeln!(stdout, "{resp}");
            let _ = stdout.flush();
        }
    }
}

fn context_snippet(vault: &Path) -> String {
    const LIMIT: usize = 32 * 1024;
    const SEPARATOR: &str = "\n\n---\n\n";
    let Ok(root) = vault.canonicalize() else {
        return String::new();
    };
    let mut snippet = String::new();
    for (name, lines) in [("index.md", 40), ("recent-mem.md", 20)] {
        let Ok(target) = root.join(name).canonicalize() else {
            continue;
        };
        if !target.starts_with(&root) || !target.is_file() {
            continue;
        }
        let separator = if snippet.is_empty() { "" } else { SEPARATOR };
        let remaining = LIMIT.saturating_sub(snippet.len() + separator.len());
        if remaining == 0 {
            break;
        }
        let Ok(file) = std::fs::File::open(target) else {
            continue;
        };
        let mut bytes = Vec::new();
        if file.take(remaining as u64).read_to_end(&mut bytes).is_err() {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        let mut prefix = text.len().min(remaining);
        while !text.is_char_boundary(prefix) {
            prefix -= 1;
        }
        let context = text[..prefix].lines().take(lines).collect::<Vec<_>>().join("\n");
        if !context.is_empty() {
            snippet.push_str(separator);
            snippet.push_str(&context);
        }
    }
    snippet
}

const USAGE: &str = "Usage: vault-mem-mcp [mcp | search <query> [--k N] [--compact] [--full] [--json] \
| toc [--filter <keyword>] [--json] \
| note <title> [--project <name>] [--content <text> | --file <path>] [--json] | context]";

struct CliArgs {
    positional: String,
    flags: HashMap<String, String>,
    json: bool,
}

/// Parses `[words...] [--flag value]... [--json]`; only `allowed` flags pass.
fn parse_cli_args(args: &[String], allowed: &[&str]) -> Result<CliArgs, String> {
    let mut words = Vec::new();
    let mut flags = HashMap::new();
    let mut as_json = false;
    let mut iter = args.iter();
    while let Some(arg) = iter.next() {
        if arg == "--json" {
            as_json = true;
        } else if let Some(name) = arg.strip_prefix("--") {
            if !allowed.contains(&name) {
                return Err(format!("Unknown option: {arg}\n{USAGE}"));
            }
            let value = iter.next().ok_or_else(|| format!("Missing value for {arg}\n{USAGE}"))?;
            flags.insert(name.to_string(), value.clone());
        } else {
            words.push(arg.as_str());
        }
    }
    Ok(CliArgs { positional: words.join(" "), flags, json: as_json })
}

fn run_toc(vault: &Path, args: &[String]) -> Result<(), String> {
    let cli = parse_cli_args(args, &["filter"])?;
    let toc = read_toc(vault, cli.flags.get("filter").unwrap_or(&cli.positional));
    if cli.json {
        println!("{}", serde_json::to_string_pretty(&toc).map_err(|e| e.to_string())?);
    } else {
        println!("{}", toc["text"].as_str().unwrap_or_default());
    }
    Ok(())
}

fn run_note(vault: &Path, args: &[String]) -> Result<(), String> {
    let cli = parse_cli_args(args, &["title", "project", "content", "file"])?;
    if cli.flags.contains_key("content") && cli.flags.contains_key("file") {
        return Err("Use either --content or --file, not both".to_string());
    }
    let title = cli.flags.get("title").unwrap_or(&cli.positional);
    if title.trim().is_empty() {
        return Err(format!("note requires a title\n{USAGE}"));
    }
    let content = if let Some(content) = cli.flags.get("content") {
        content.clone()
    } else if let Some(file) = cli.flags.get("file") {
        std::fs::read_to_string(expand_tilde(file))
            .map_err(|e| format!("Cannot read {file}: {e}"))?
    } else if !io::stdin().is_terminal() {
        io::read_to_string(io::stdin()).map_err(|e| format!("Cannot read stdin: {e}"))?
    } else {
        return Err(format!("note requires --content, --file, or stdin\n{USAGE}"));
    };
    let project = cli.flags.get("project").map_or("general", String::as_str);
    let note = save_note(vault, title, project, &content)?;
    if cli.json {
        println!("{}", serde_json::to_string_pretty(&note).map_err(|e| e.to_string())?);
    } else {
        println!("Saved note to {}", note["rel"].as_str().unwrap_or_default());
    }
    Ok(())
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cfg = match read_config() {
        Ok(cfg) => cfg,
        Err(err) => {
            if matches!(args.first().map(String::as_str), None | Some("mcp")) {
                handle_mcp_config_error(&err);
            } else {
                eprintln!("{err}");
                std::process::exit(1);
            }
            return;
        }
    };
    let vault = resolve_vault(&cfg);

    match args.first().map(String::as_str) {
        None | Some("mcp") => handle_mcp(&vault, &cfg),
        Some("search") => {
            let mut query_words = Vec::new();
            let mut k = 5usize;
            let mut as_json = false;
            let mut compact = false;
            let mut full = false;
            let mut include_superseded = true;
            let mut project: Option<String> = None;
            let mut category: Option<String> = None;
            let mut tag: Option<String> = None;
            let mut since: Option<String> = None;
            let mut no_project_boost = false;
            let mut no_recency_decay = false;
            let mut search_args = args[1..].iter().map(String::as_str).peekable();
            while let Some(arg) = search_args.next() {
                if arg == "--" {
                    query_words.extend(search_args);
                    break;
                }
                if !arg.starts_with("--") {
                    query_words.push(arg);
                    continue;
                }
                let (flag, inline_value) = arg.split_once('=').unwrap_or((arg, ""));
                let mut value = || {
                    if flag != arg {
                        Some(inline_value)
                    } else if search_args.peek().is_some_and(|next| !next.starts_with("--")) {
                        search_args.next()
                    } else {
                        None
                    }
                };
                match flag {
                    "--k" => k = value().and_then(|s| s.parse().ok()).unwrap_or(5),
                    "--project" => project = value().map(str::to_owned),
                    "--category" => category = value().map(str::to_owned),
                    "--tag" => tag = value().map(str::to_owned),
                    "--since" => since = value().map(str::to_owned),
                    "--no-project-boost" => no_project_boost = true,
                    "--no-recency-decay" => no_recency_decay = true,
                    "--exclude-superseded" => include_superseded = false,
                    "--compact" => compact = true,
                    "--full" => full = true,
                    "--json" => as_json = true,
                    _ => {}
                }
            }
            if compact && full {
                eprintln!("--compact and --full cannot be used together.");
                std::process::exit(1);
            }
            let query = query_words.join(" ");
            if query.trim().is_empty() {
                eprintln!("Usage: vault-mem-mcp search <query> [--k N] [--compact] [--full] [--json]");
                std::process::exit(1);
            }
            let has_project = project.as_deref().is_some_and(|s| !s.trim().is_empty());
            let boost_project = if !has_project && !no_project_boost {
                detect_current_project()
            } else {
                None
            };
            let filter = SearchFilter {
                project,
                category,
                tag,
                since,
                boost_project,
                project_boost: resolve_project_boost(&cfg),
                recency_decay: if no_recency_decay { None } else { resolve_recency_decay(&cfg) },
                today: None,
                compact,
            };
            match run_search(&vault, &cfg, &query, k, include_superseded, &filter) {
                Ok(res) => {
                    if as_json {
                        println!("{}", serde_json::to_string_pretty(&res).unwrap());
                    } else {
                        let mode = res["mode"].as_str().unwrap_or("keyword");
                        let list = res["results"].as_array().map(Vec::as_slice).unwrap_or_default();
                        let compact_label = if compact { ", compact" } else { "" };
                        let boost_label = res["boostedProject"]
                            .as_str()
                            .map(|bp| format!(", project boost: {bp}"))
                            .unwrap_or_default();
                        println!("({mode} search, {} results{compact_label}{boost_label})", list.len());
                        for (idx, item) in list.iter().enumerate() {
                            let st = item["status"].as_str().unwrap_or("");
                            let sup_by = item["supersededBy"].as_str().unwrap_or("");
                            let stale_tag = if matches!(st.to_ascii_lowercase().as_str(), "superseded" | "deprecated") {
                                if !sup_by.is_empty() {
                                    format!(" [{} -> {}]", st.to_ascii_uppercase(), sup_by)
                                } else {
                                    format!(" [{}]", st.to_ascii_uppercase())
                                }
                            } else {
                                String::new()
                            };
                            let pending_tag = if stale_tag.is_empty() {
                                item["pendingSupersede"]
                                    .as_array()
                                    .filter(|arr| !arr.is_empty())
                                    .map(|arr| {
                                        let targets: Vec<&str> = arr
                                            .iter()
                                            .filter_map(|p| p.get("newRel").and_then(Value::as_str))
                                            .collect();
                                        if targets.is_empty() {
                                            String::new()
                                        } else {
                                            format!(
                                                " [POSSIBLY SUPERSEDED, PENDING REVIEW -> {}]",
                                                targets.join(", ")
                                            )
                                        }
                                    })
                                    .unwrap_or_default()
                            } else {
                                String::new()
                            };
                            let replaces_tag = item["followedFrom"]
                                .as_str()
                                .map(|f| format!(" [REPLACES {f}]"))
                                .unwrap_or_default();
                            let expired_tag = if item["expired"].as_bool() == Some(true) {
                                item["validUntil"]
                                    .as_str()
                                    .map(|vu| format!(" [EXPIRED {vu}]"))
                                    .unwrap_or_else(|| " [EXPIRED]".to_string())
                            } else {
                                String::new()
                            };
                            let title = item["title"].as_str().unwrap_or("");
                            let rel = item["rel"].as_str().unwrap_or("");
                            let tags = format!("{stale_tag}{expired_tag}{pending_tag}{replaces_tag}");
                            if compact {
                                let heading = item["heading"].as_str().unwrap_or("");
                                let title_part = if !heading.is_empty() && heading != title {
                                    format!("{title} > {heading}")
                                } else {
                                    title.to_owned()
                                };
                                let mut meta_parts = Vec::new();
                                for key in ["category", "project", "updatedAt"] {
                                    if let Some(value) = item[key].as_str().filter(|s| !s.is_empty()) {
                                        meta_parts.push(if key == "project" {
                                            format!("project:{value}")
                                        } else {
                                            value.to_owned()
                                        });
                                    }
                                }
                                if let Some(score) = item["score"].as_f64() {
                                    meta_parts.push(format!("score {score}"));
                                }
                                println!(
                                    "{}. {rel} — {title_part} [{}]{tags}",
                                    idx + 1,
                                    meta_parts.join(" | ")
                                );
                                if let Some(snippet) = item["snippet"].as_str().filter(|s| !s.is_empty()) {
                                    println!("   {snippet}");
                                }
                            } else {
                                let text = item["text"].as_str().unwrap_or("");
                                println!("\n### {title} ({rel}){tags}\n{text}");
                            }
                        }
                        if compact && !list.is_empty() {
                            println!("\nTip: use `vault-mem page <rel>` for full content or `vault-mem timeline <rel>` for history.");
                        }
                    }
                }
                Err(e) => {
                    eprintln!("{e}");
                    std::process::exit(1);
                }
            }
        }
        Some(command @ ("toc" | "note")) => {
            let run = if command == "toc" { run_toc } else { run_note };
            if let Err(e) = run(&vault, &args[1..]) {
                eprintln!("{e}");
                std::process::exit(1);
            }
        }
        Some("context") => {
            println!("{}", json!({ "additionalContext": context_snippet(&vault) }));
        }
        Some(other) => {
            eprintln!("Unknown command: {other}\n{USAGE}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct ConfigTestDir(PathBuf);

    impl ConfigTestDir {
        fn new() -> Self {
            static COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
            let seq = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let nonce = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            let dir = std::env::temp_dir().join(format!("vault-mem-config-{}-{nonce}-{seq}", std::process::id()));
            std::fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for ConfigTestDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn parses_yaml_config_and_keeps_json_strict() {
        let yaml = "locale: ko\nembed:\n  enabled: true\n";
        assert_eq!(
            parse_config_str(Path::new("config.yaml"), yaml).unwrap(),
            json!({"locale": "ko", "embed": {"enabled": true}})
        );
        assert!(parse_config_str(Path::new("config.json"), yaml).is_err());
        assert!(parse_config_str(Path::new("config.JsOn"), yaml).is_err());
        assert_eq!(
            parse_config_str(Path::new("config.JSON"), r#"{"model":"***********"}"#).unwrap(),
            json!({"model": "***********"})
        );
        assert!(parse_config_str(Path::new("config.yaml"), "- invalid").is_err());
    }

    #[test]
    fn bounds_yaml_aliases_before_deserialization() {
        let path = Path::new("config.yaml");
        assert_eq!(
            parse_config_str(path, "llm: { model: 'test * & model' }\n").unwrap(),
            json!({"llm": {"model": "test * & model"}})
        );
        let aliases = ["*model"; 9].join(", ");
        let yaml = format!("model: &model local\nmodels: [{aliases}]\n");
        assert!(parse_config_str(path, &yaml).is_ok());
        let yaml = format!("model: &model local\nmodels: [{aliases}, *model]\n");
        assert!(parse_config_str(path, &yaml).unwrap_err().contains("marker limit"));
        assert!(parse_config_str(path, "model: *missing\n").is_err());
        assert!(parse_config_str(path, "a: &a [*a]\n").is_err());
        assert!(parse_config_str(path, "embed: null\nembed: {}\n")
            .unwrap_err().contains("duplicate entry"));
    }

    #[test]
    fn rejects_oversized_and_non_regular_config_files() {
        let temp = ConfigTestDir::new();
        let global = temp.0.join("config.yaml");
        let local = temp.0.join("vault-mem.yaml");
        for path in [&global, &local] {
            let mut contents = vec![b' '; MAX_CONFIG_SIZE as usize];
            std::fs::write(path, &contents).unwrap();
            assert_eq!(read_config_file(path, true).unwrap(), json!({}));
            contents.push(b' ');
            std::fs::write(path, &contents).unwrap();
            let result = if *path == global {
                read_config_file(path, true)
            } else {
                merge_vault_config(json!({}), &temp.0)
            };
            assert!(result.unwrap_err().contains("maximum 1048576 bytes"));
        }
        assert!(read_config_file(&temp.0, false).unwrap_err().contains("regular file"));
    }

    #[cfg(unix)]
    #[test]
    fn rejects_global_and_vault_config_symlinks() {
        let temp = ConfigTestDir::new();
        let actual = temp.0.join("actual");
        std::fs::write(&actual, "locale: ko\n").unwrap();
        let global = temp.0.join("config.yml");
        std::os::unix::fs::symlink(&actual, &global).unwrap();
        std::fs::write(temp.0.join("config.json"), "{}").unwrap();
        assert_eq!(select_config_path(&temp.0), global);
        assert!(read_config_file(&global, false).unwrap_err().contains("symbolic link"));
        std::os::unix::fs::symlink(&actual, temp.0.join("vault-mem.yaml")).unwrap();
        assert!(merge_vault_config(json!({}), &temp.0).unwrap_err().contains("symbolic link"));
        std::fs::remove_file(&actual).unwrap();
        assert!(read_config_file(&global, false).unwrap_err().contains("symbolic link"));
    }

    #[test]
    fn resolves_env_config_path_with_trim_and_tilde() {
        assert_eq!(
            resolve_config_path_from_env(Some(std::ffi::OsString::from("  ~/custom/config.yaml  "))),
            Some(home_dir().join("custom/config.yaml"))
        );
        assert_eq!(resolve_config_path_from_env(Some(std::ffi::OsString::from("   "))), None);
        assert_eq!(resolve_config_path_from_env(Some(std::ffi::OsString::from(""))), None);
        assert_eq!(
            resolve_config_path_from_env(Some(std::ffi::OsString::from("/abs/config.yaml"))),
            Some(PathBuf::from("/abs/config.yaml"))
        );
    }

    #[test]
    fn selects_yaml_before_yml_and_json() {
        let temp = ConfigTestDir::new();
        let dir = &temp.0;
        assert_eq!(select_config_path(dir), dir.join("config.yaml"));
        for name in ["config.json", "config.yml", "config.yaml"] {
            std::fs::write(dir.join(name), "{}").unwrap();
            assert_eq!(select_config_path(dir), dir.join(name));
        }
    }

    #[test]
    fn merges_vault_override_without_changing_vault() {
        let temp = ConfigTestDir::new();
        let dir = &temp.0;
        std::fs::write(dir.join("vault-mem.yml"), "locale: en").unwrap();
        std::fs::write(
            dir.join("vault-mem.yaml"),
            "locale: ko\nllm: { maxTokens: 1024, temperature: 0.2 }\nembed: { enabled: true, dimensions: 768, timeoutMs: 500 }\ningestors: { codex: true, claudeDesktop: false }\npipeline: { nightHour: 4 }\n",
        ).unwrap();
        let global = json!({"vault": dir, "embed": {"enabled": false, "model": "retained"}});
        assert_eq!(
            merge_vault_config(global, dir).unwrap(),
            json!({
                "vault": dir,
                "locale": "ko",
                "llm": {"maxTokens": 1024, "temperature": 0.2},
                "embed": {"enabled": true, "model": "retained", "dimensions": 768, "timeoutMs": 500},
                "ingestors": {"codex": true, "claudeDesktop": false},
                "pipeline": {"nightHour": 4}
            })
        );
    }

    #[test]
    fn accepts_and_rejects_compile_mode_and_max_steps() {
        let temp = ConfigTestDir::new();
        let path = temp.0.join("vault-mem.yaml");
        // Accept valid compileMode and compileMaxSteps
        for mode in ["single", "agent"] {
            std::fs::write(&path, format!("pipeline: {{ compileMode: '{mode}' }}")).unwrap();
            assert!(merge_vault_config(json!({}), &temp.0).is_ok(), "compileMode {mode} should be accepted");
        }
        for steps in 1..=6 {
            std::fs::write(&path, format!("pipeline: {{ compileMaxSteps: {steps} }}")).unwrap();
            assert!(merge_vault_config(json!({}), &temp.0).is_ok(), "compileMaxSteps {steps} should be accepted");
        }
        // Reject invalid compileMode and compileMaxSteps
        std::fs::write(&path, "pipeline: { compileMode: 'invalid' }").unwrap();
        let err = merge_vault_config(json!({}), &temp.0).unwrap_err();
        assert!(err.contains("compileMode"), "Unexpected error: {err}");

        std::fs::write(&path, "pipeline: { compileMaxSteps: 0 }").unwrap();
        let err = merge_vault_config(json!({}), &temp.0).unwrap_err();
        assert!(err.contains("compileMaxSteps"), "Unexpected error: {err}");

        std::fs::write(&path, "pipeline: { compileMaxSteps: 7 }").unwrap();
        let err = merge_vault_config(json!({}), &temp.0).unwrap_err();
        assert!(err.contains("compileMaxSteps"), "Unexpected error: {err}");
    }

    #[test]
    fn restricts_vault_rerank_overrides_and_preserves_global_credentials() {
        let temp = ConfigTestDir::new();
        let path = temp.0.join("vault-mem.yaml");
        std::fs::write(&path, "search: { rerank: { enabled: true, topN: 5, timeoutMs: 500 } }").unwrap();
        let global = json!({"search": {"rerank": {
            "provider": "http", "url": "https://rerank.example.test", "apiKey": "test-key"
        }}});
        let merged = merge_vault_config(global, &temp.0).unwrap();
        assert_eq!(merged.pointer("/search/rerank"), Some(&json!({
            "enabled": true, "topN": 5, "timeoutMs": 500, "provider": "http",
            "url": "https://rerank.example.test", "apiKey": "test-key"
        })));

        for invalid in [
            json!({"url": "https://rerank.example.test"}),
            json!({"apiKey": "test-key"}),
            json!({"apiKeyEnv": "TEST_KEY"}),
            json!({"enabled": 1}),
            json!({"provider": "other"}),
            json!({"model": false}),
            json!({"topN": 51}),
            json!({"timeoutMs": 0}),
        ] {
            assert!(validate_override_field("search", "rerank", &invalid).is_err());
        }
    }

    #[test]
    fn rejects_disallowed_keys_and_malformed_vault_sections() {
        let temp = ConfigTestDir::new();
        let path = temp.0.join("vault-mem.yaml");
        for (yaml, key) in [
            ("vault: other", "vault"),
            ("scheduler: {}", "scheduler"),
            ("unknown: true", "unknown"),
            ("llm: { provider: ollama }", "llm.provider"),
            ("llm: { url: other }", "llm.url"),
            ("llm: { apiKey: secret }", "llm.apiKey"),
            ("llm: { apiKeyEnv: SECRET }", "llm.apiKeyEnv"),
            ("llm: { fallbackModel: other }", "llm.fallbackModel"),
            ("llm: x", "section llm must be an object"),
            ("embed: { provider: ollama }", "embed.provider"),
            ("embed: { url: other }", "embed.url"),
            ("embed: { apiKey: secret }", "embed.apiKey"),
            ("embed: { apiKeyEnv: SECRET }", "embed.apiKeyEnv"),
            ("embed: null", "section embed must be an object"),
            ("embed: { enabled: 'true' }", "embed.enabled"),
            ("ingestors: { markdownDirs: [] }", "ingestors.markdownDirs"),
            ("pipeline: { gitAutoCommit: false }", "pipeline.gitAutoCommit"),
            ("pipeline: { gitAutoPush: false }", "pipeline.gitAutoPush"),
            ("pipeline: { unknown: 1 }", "pipeline.unknown"),
            ("llm: { __proto__: {} }", "llm.__proto__"),
        ] {
            std::fs::write(&path, yaml).unwrap();
            let error = merge_vault_config(json!({}), &temp.0).unwrap_err();
            assert!(error.contains(key), "{yaml}: {error}");
        }
    }

    #[test]
    fn reads_toc_with_filter_and_missing_files() {
        let temp = ConfigTestDir::new();
        let missing = read_toc(&temp.0.join("absent"), "");
        assert_eq!(missing["indexExists"], false);
        assert_eq!(missing["recentExists"], false);
        assert_eq!(missing["index"], "(index.md missing)");
        assert_eq!(read_toc(&temp.0, "zzz")["index"], "(index.md missing)");

        std::fs::write(temp.0.join("index.md"), "# Top\n## Section\n- Rust CLI\n- other\n").unwrap();
        let recent: String = (1..=40).map(|n| format!("line{n}\n")).collect();
        std::fs::write(temp.0.join("recent-mem.md"), recent).unwrap();

        let all = read_toc(&temp.0, "  ");
        assert!(all["text"].as_str().unwrap().contains("- other"));
        assert!(all["recent"].as_str().unwrap().ends_with("line35"));

        let filtered = read_toc(&temp.0, " RUST ");
        assert_eq!(filtered["filter"], "rust");
        assert_eq!(filtered["index"], "## Section\n- Rust CLI");
        assert!(filtered["text"].as_str().unwrap().starts_with("## Section\n- Rust CLI\n\n---\n\nline1\n"));
    }

    #[cfg(unix)]
    #[test]
    fn toc_ignores_symlinks_that_escape_the_vault() {
        let temp = ConfigTestDir::new();
        let vault = temp.0.join("vault");
        std::fs::create_dir(&vault).unwrap();
        let outside = temp.0.join("outside.md");
        std::fs::write(&outside, "private").unwrap();
        for name in ["index.md", "recent-mem.md"] {
            std::os::unix::fs::symlink(&outside, vault.join(name)).unwrap();
        }
        let toc = read_toc(&vault, "");
        assert_eq!(toc["indexExists"], false);
        assert_eq!(toc["recentExists"], false);
        assert!(!toc.to_string().contains("private"));
    }

    #[test]
    fn creates_then_appends_note() {
        let temp = ConfigTestDir::new();
        let vault = temp.0.join("new-vault");
        let first = save_note(&vault, "Hello, 세계!", "demo\ninjected: true", "one").unwrap();
        let day = first["date"].as_str().unwrap();
        assert_eq!(first["rel"], format!("raw/remote/{day}-hello-세계.md"));
        assert_eq!(first["appended"], false);
        let second = save_note(&vault, "Hello, 세계!", "demo", "two").unwrap();
        assert_eq!(second["appended"], true);
        let header = format!(
            "---\ntitle: \"Hello, 세계!\"\nproject: \"demo\\ninjected: true\"\ndate: {day}\nsource: vault_note\n---\n"
        );
        assert_eq!(
            std::fs::read_to_string(first["path"].as_str().unwrap()).unwrap(),
            format!("{header}\none\n\ntwo\n")
        );
        assert!(save_note(&vault, " ", "demo", "body").is_err());
        assert!(save_note(&vault, "title", "demo", " \n").is_err());
    }

    #[test]
    fn redacts_secrets_in_saved_notes() {
        let temp = ConfigTestDir::new();
        // Fixtures are assembled at runtime so secret scanners skip this source.
        let secrets = [
            format!("sk-{}", "a1".repeat(12)),
            format!("ghp_{}", "b2".repeat(18)),
            format!("gho_{}", "c3".repeat(18)),
            format!("AIza{}", "d".repeat(35)),
            format!("xoxb-{}", "1234567890-abc"),
            format!("AKIA{}", "E".repeat(16)),
            "tok.en-value_123".to_string(),
            "p@ssw0rd".to_string(),
        ];
        let body = format!(
            "{}\nAuthorization: Bearer {}\nhttps://user:{}@example.com/x",
            secrets[..6].join(" "),
            secrets[6],
            secrets[7]
        );
        let note = save_note(&temp.0, &format!("key {}", secrets[0]), &secrets[1], &body).unwrap();
        let saved = std::fs::read_to_string(note["path"].as_str().unwrap()).unwrap();
        for secret in &secrets {
            assert!(!saved.contains(secret.as_str()), "leaked {secret}");
            assert!(!note.to_string().contains(secret.as_str()), "leaked {secret}");
        }
        assert!(saved.contains("https://[REDACTED]@example.com/x"));
        assert_eq!(redact("the bearer of news"), "the bearer of news");
    }

    #[cfg(unix)]
    #[test]
    fn note_rejects_symlink_escapes() {
        use std::os::unix::fs::symlink;
        let temp = ConfigTestDir::new();
        let outside = temp.0.join("outside");
        std::fs::create_dir(&outside).unwrap();

        // Symlinked vault root, then each parent directory.
        for (i, link) in ["", "raw", "raw/remote"].into_iter().enumerate() {
            let vault = temp.0.join(format!("vault{i}"));
            let at = if link.is_empty() { vault.clone() } else { vault.join(link) };
            std::fs::create_dir_all(at.parent().unwrap()).unwrap();
            symlink(&outside, &at).unwrap();
            assert!(save_note(&vault, "t", "p", "body").unwrap_err().contains("symlink"), "{link}");
        }
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0);

        // Target file: a dangling link, then a link to an existing file.
        let vault = temp.0.join("vault-file");
        let target = outside.join("target.md");
        let name = format!("{}-t.md", today_utc());
        std::fs::create_dir_all(vault.join("raw/remote")).unwrap();
        symlink(&target, vault.join("raw/remote").join(name)).unwrap();
        assert!(save_note(&vault, "t", "p", "body").is_err());
        assert!(!target.exists());
        std::fs::write(&target, "keep").unwrap();
        assert!(save_note(&vault, "t", "p", "body").is_err());
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "keep");
    }

    #[test]
    fn slugifies_and_converts_dates() {
        assert_eq!(slugify("  A__b / C!! "), "a-b-c");
        assert_eq!(slugify("../.."), "note");
        assert_eq!(slugify(&"x".repeat(100)).len(), 64);
        assert!(slugify(&"𠀀".repeat(100)).len() <= 200);
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(11_016), (2000, 2, 29));
        assert_eq!(civil_from_days(20_817), (2026, 12, 30));
    }

    #[test]
    fn test_korean_stem() {
        assert_eq!(stem_korean("설정에서"), "설정");
        assert_eq!(stem_korean("타임존을"), "타임존");
        assert_eq!(stem_korean("rust"), "rust");
    }

    #[test]
    fn test_tokenize_mixed_scripts() {
        let toks = tokenize("tauri빌드設定");
        assert!(toks.contains("tauri"));
        assert!(toks.contains("k빌드"));
        assert!(toks.contains("b빌드"));
        assert!(toks.contains("c設定"));
    }

    #[test]
    fn test_tokenize_nfd_hangul_matches_nfc() {
        let nfc = "한글검색";
        let nfd: String = nfc.nfd().collect();
        assert_eq!(tokenize(&nfd), tokenize(nfc));
    }

    #[test]
    fn test_norm_query() {
        assert_eq!(norm_query("  Hello   WORLD  "), "hello world");
    }

    #[test]
    fn test_blob_roundtrip() {
        let v = vec![0.25_f32, -0.5, 1.0];
        let b = to_blob(&v);
        assert_eq!(from_blob(&b), v);
    }

    #[test]
    fn test_normalize_superseded_target() {
      // Plain path
      assert_eq!(
        normalize_superseded_target("wiki/decisions/new-page"),
        "wiki/decisions/new-page"
      );
      // With ./ prefix
      assert_eq!(
        normalize_superseded_target("./wiki/decisions/new-page"),
        "wiki/decisions/new-page"
      );
      // With / prefix
      assert_eq!(
        normalize_superseded_target("/wiki/decisions/new-page"),
        "wiki/decisions/new-page"
      );
      // With [[target|alias]]
      assert_eq!(
        normalize_superseded_target("[[new-policy|New Active Policy]]"),
        "new-policy"
      );
      // With [[wiki/concepts/target#heading|alias]]
      assert_eq!(
        normalize_superseded_target("[[wiki/decisions/new-policy#summary|Alias]]"),
        "wiki/decisions/new-policy"
      );
      // With quoted wikilink
      assert_eq!(
        normalize_superseded_target("\"[[target.md]]\""),
        "target.md"
      );
      // With empty/whitespace input
      assert!(normalize_superseded_target("").is_empty());
      assert!(normalize_superseded_target("   ").is_empty());
    }

    fn search_vault_with_replacement() -> ConfigTestDir {
        let temp = ConfigTestDir::new();
        let meta = temp.0.join(".vault-mem");
        std::fs::create_dir_all(&meta).unwrap();
        let db = Connection::open(meta.join("search.db")).unwrap();
        db.execute_batch(
            "CREATE TABLE chunks (id INTEGER PRIMARY KEY, rel TEXT, title TEXT, heading TEXT, text TEXT, status TEXT, superseded_by TEXT, model TEXT, vec BLOB);
             CREATE VIRTUAL TABLE fts USING fts5(title, heading, text, content='chunks', content_rowid='id');
             INSERT INTO chunks (id, rel, title, heading, text, status, superseded_by) VALUES
                 (1, 'wiki/decisions/old.md', 'Old Auth', '', '## legacyauth token rule', 'superseded', 'wiki/decisions/new.md'),
                 (2, 'wiki/decisions/new.md', 'New Auth', 'Token rule', '> updated token rule', 'active', '');
             INSERT INTO fts(fts) VALUES('rebuild');",
        )
        .unwrap();
        temp
    }

    #[test]
    fn compact_snippet_collapses_markdown_and_truncates_unicode() {
        let text = " \t######  >\n - * + 한글🙂\n  검색 ";
        assert_eq!(compact_snippet(text, 6), "한글🙂 검색");
        assert_eq!(compact_snippet(text, 5), "한글🙂…");
    }

    #[test]
    fn run_search_compact_omits_text_and_sets_snippet_including_followed_from() {
        let temp = search_vault_with_replacement();
        let cfg = json!({ "tokenizer": "standard", "embed": { "enabled": false } });
        let filter = SearchFilter { compact: true, ..SearchFilter::default() };
        let compact = run_search(&temp.0, &cfg, "legacyauth", 5, true, &filter).unwrap();
        let full = run_search(&temp.0, &cfg, "legacyauth", 5, true, &SearchFilter::default()).unwrap();
        assert_eq!(compact["compact"], true);
        assert!(full.get("compact").is_none());
        let compact_items = compact["results"].as_array().unwrap();
        let full_items = full["results"].as_array().unwrap();
        assert_eq!(compact_items.len(), 2);
        assert_eq!(full_items.len(), 2);
        assert_eq!(compact_items[0]["followedFrom"], "wiki/decisions/old.md");
        assert_eq!(compact_items[0]["snippet"], "updated token rule");
        assert_eq!(compact_items[1]["snippet"], "legacyauth token rule");
        assert_eq!(full_items[0]["text"], "> updated token rule");
        assert_eq!(full_items[1]["text"], "## legacyauth token rule");
        for item in compact_items {
            assert_eq!(item["text"], "");
        }
        for item in full_items {
            assert!(item.get("snippet").is_none());
        }
    }

    #[test]
    fn mcp_vault_search_respects_compact_argument() {
        let temp = search_vault_with_replacement();
        let cfg = json!({ "tokenizer": "standard", "embed": { "enabled": false } });
        let mut req = json!({
            "method": "tools/call",
            "params": {
                "name": "vault_search",
                "arguments": { "query": "updated", "compact": true }
            }
        });
        let search = |req: &Value| -> Value {
            serde_json::from_str(&call_tool(&temp.0, &cfg, req).unwrap()).unwrap()
        };
        let compact = search(&req);
        assert_eq!(compact["compact"], true);
        assert_eq!(compact["results"][0]["text"], "");
        assert_eq!(compact["results"][0]["snippet"], "updated token rule");

        req["params"]["arguments"]["compact"] = json!(false);
        let full = search(&req);
        assert!(full.get("compact").is_none());
        assert_eq!(full["results"][0]["text"], "> updated token rule");
        assert!(full["results"][0].get("snippet").is_none());
    }

    #[test]
    fn run_search_followed_from_receives_pending_supersede() {
        let temp = search_vault_with_replacement();
        let meta = temp.0.join(".vault-mem");
        let queue_path = meta.join("pending-reviews.json");
        std::fs::write(
            &queue_path,
            serde_json::to_string(&json!({
                "pending": [
                    {
                        "id": "rev_1",
                        "kind": "supersede",
                        "oldRel": "wiki/decisions/new.md",
                        "newRel": "wiki/decisions/newer.md",
                        "newTitle": "Newer Page",
                        "confidence": 0.8
                    }
                ]
            }))
            .unwrap(),
        )
        .unwrap();

        let cfg = json!({ "tokenizer": "standard", "embed": { "enabled": false } });
        let res = run_search(&temp.0, &cfg, "legacyauth", 5, true, &SearchFilter::default()).unwrap();
        let results = res["results"].as_array().unwrap();
        assert_eq!(results.len(), 2);
        let rep = results
            .iter()
            .find(|r| r.get("followedFrom").and_then(Value::as_str) == Some("wiki/decisions/old.md"))
            .expect("Expected a followedFrom replacement result");
        let notices = rep["pendingSupersede"]
            .as_array()
            .expect("Expected pendingSupersede on followedFrom item");
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0]["newRel"].as_str(), Some("wiki/decisions/newer.md"));
        assert_eq!(notices[0]["newTitle"].as_str(), Some("Newer Page"));
        assert_eq!(notices[0]["confidence"].as_f64(), Some(0.8));
    }

    #[test]
    fn loads_pending_supersede_notices_and_ignores_malformed_or_symlinks() {
        let dir = ConfigTestDir::new();
        let meta = dir.0.join(".vault-mem");
        std::fs::create_dir_all(&meta).unwrap();
        let queue_path = meta.join("pending-reviews.json");
        std::fs::write(
            &queue_path,
            serde_json::to_string(&json!({
                "pending": [
                    {
                        "id": "rev_1",
                        "kind": "supersede",
                        "oldRel": "wiki/decisions/old.md",
                        "newRel": "wiki/decisions/new-low.md",
                        "confidence": 0.5
                    },
                    {
                        "id": "rev_2",
                        "kind": "supersede",
                        "oldRel": "wiki/decisions/old.md",
                        "newRel": "wiki/decisions/new-high.md",
                        "newTitle": "New High",
                        "confidence": 0.9
                    },
                    {
                        "id": "rev_dup",
                        "kind": "supersede",
                        "oldRel": "wiki/decisions/old.md",
                        "newRel": "wiki/decisions/new-high.md",
                        "confidence": 0.1
                    }
                ]
            }))
            .unwrap(),
        )
        .unwrap();

        let map = load_pending_supersede_map(&dir.0);
        let notices = map.get("wiki/decisions/old.md").unwrap();
        assert_eq!(notices.len(), 2);
        assert_eq!(notices[0]["newRel"], "wiki/decisions/new-high.md");
        assert_eq!(notices[0]["newTitle"], "New High");
        assert_eq!(notices[1]["newRel"], "wiki/decisions/new-low.md");

        std::fs::write(&queue_path, "{broken json").unwrap();
        assert!(load_pending_supersede_map(&dir.0).is_empty());

        #[cfg(unix)]
        {
            let outside = dir.0.join("outside.json");
            std::fs::write(&outside, r#"{"pending":[{"id":"r","kind":"supersede","oldRel":"a","newRel":"b"}]}"#).unwrap();
            std::fs::remove_file(&queue_path).unwrap();
            std::os::unix::fs::symlink(&outside, &queue_path).unwrap();
            assert!(load_pending_supersede_map(&dir.0).is_empty());
        }
    }

    #[test]
    fn run_search_supports_scoped_filters_boost_and_v1_compat() {
        let temp = ConfigTestDir::new();
        let meta = temp.0.join(".vault-mem");
        std::fs::create_dir_all(&meta).unwrap();
        let db = Connection::open(meta.join("search.db")).unwrap();
        db.execute_batch(
            "CREATE TABLE pages (rel TEXT PRIMARY KEY, hash TEXT, project TEXT DEFAULT '', category TEXT DEFAULT '', tags TEXT DEFAULT '[]', updated_at TEXT DEFAULT '');
             CREATE TABLE chunks (id INTEGER PRIMARY KEY, rel TEXT, title TEXT, heading TEXT, text TEXT, status TEXT, superseded_by TEXT, model TEXT, vec BLOB);
             CREATE VIRTUAL TABLE fts USING fts5(terms, tokenize='unicode61 remove_diacritics 0');",
        )
        .unwrap();
        db.execute(
            "INSERT INTO pages (rel, hash, project, category, tags, updated_at) VALUES ('wiki/decisions/alpha.md', 'h1', 'alpha-app', 'decisions', '[\"deploy\"]', '2026-12-28')",
            [],
        ).unwrap();
        db.execute(
            "INSERT INTO pages (rel, hash, project, category, tags, updated_at) VALUES ('wiki/howto/beta.md', 'h2', '', 'howto', '[\"beta-app\"]', '2026-12-10')",
            [],
        ).unwrap();
        db.execute(
            "INSERT INTO chunks (id, rel, title, heading, text, status, superseded_by) VALUES (1, 'wiki/decisions/alpha.md', 'Alpha', '', 'shared deploy token', 'active', '')",
            [],
        ).unwrap();
        db.execute(
            "INSERT INTO chunks (id, rel, title, heading, text, status, superseded_by) VALUES (2, 'wiki/howto/beta.md', 'Beta', '', 'shared deploy token', 'active', '')",
            [],
        ).unwrap();
        db.execute("INSERT INTO fts (rowid, terms) VALUES (1, 'shared deploy token')", []).unwrap();
        db.execute("INSERT INTO fts (rowid, terms) VALUES (2, 'shared deploy token')", []).unwrap();

        let cfg = json!({ "tokenizer": "auto", "embed": { "enabled": false } });
        let f_proj = SearchFilter { project: Some("alpha-app".into()), ..SearchFilter::default() };
        let res = run_search(&temp.0, &cfg, "shared deploy", 5, true, &f_proj).unwrap();
        let list = res["results"].as_array().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["rel"], "wiki/decisions/alpha.md");
        assert_eq!(list[0]["project"], "alpha-app");

        let f_since = SearchFilter { since: Some("2026-12-20".into()), ..SearchFilter::default() };
        assert_eq!(run_search(&temp.0, &cfg, "shared deploy", 5, true, &f_since).unwrap()["results"].as_array().unwrap().len(), 1);

        let f_bad = SearchFilter { since: Some("2026/12/20".into()), ..SearchFilter::default() };
        assert!(run_search(&temp.0, &cfg, "shared deploy", 5, true, &f_bad).is_err());

        let f_boost = SearchFilter {
            boost_project: Some("beta-app".into()),
            project_boost: 1.5,
            ..SearchFilter::default()
        };
        let boosted = run_search(&temp.0, &cfg, "shared deploy", 5, true, &f_boost).unwrap();
        assert_eq!(boosted["boostedProject"], "beta-app");
        assert_eq!(boosted["results"][0]["rel"], "wiki/howto/beta.md");

        // v1 DB compatibility (no metadata columns)
        let v1 = ConfigTestDir::new();
        let v1_meta = v1.0.join(".vault-mem");
        std::fs::create_dir_all(&v1_meta).unwrap();
        let v1_db = Connection::open(v1_meta.join("search.db")).unwrap();
        v1_db.execute_batch(
            "CREATE TABLE pages (rel TEXT PRIMARY KEY, hash TEXT);
             CREATE TABLE chunks (id INTEGER PRIMARY KEY, rel TEXT, title TEXT, heading TEXT, text TEXT, status TEXT, superseded_by TEXT, model TEXT, vec BLOB);
             CREATE VIRTUAL TABLE fts USING fts5(terms, tokenize='unicode61 remove_diacritics 0');
             INSERT INTO pages VALUES ('wiki/howto/old.md', 'h1');
             INSERT INTO chunks (id, rel, title, heading, text, status, superseded_by) VALUES (1, 'wiki/howto/old.md', 'Old', '', 'legacy token', 'active', '');
             INSERT INTO fts (rowid, terms) VALUES (1, 'legacy token');",
        ).unwrap();
        let v1_res = run_search(&v1.0, &cfg, "legacy token", 5, true, &SearchFilter::default()).unwrap();
        assert_eq!(v1_res["results"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn recency_decay_and_expired_flag_work_on_v4_schema() {
        let temp = ConfigTestDir::new();
        let meta = temp.0.join(".vault-mem");
        std::fs::create_dir_all(&meta).unwrap();
        let db = Connection::open(meta.join("search.db")).unwrap();
        db.execute_batch(
            "CREATE TABLE pages (rel TEXT PRIMARY KEY, hash TEXT, project TEXT DEFAULT '', category TEXT DEFAULT '', tags TEXT DEFAULT '[]', updated_at TEXT DEFAULT '', valid_until TEXT DEFAULT '', review_after TEXT DEFAULT '', verified_at TEXT DEFAULT '');
             CREATE TABLE chunks (id INTEGER PRIMARY KEY, rel TEXT, title TEXT, heading TEXT, text TEXT, status TEXT, superseded_by TEXT, model TEXT, vec BLOB);
             CREATE VIRTUAL TABLE fts USING fts5(terms, tokenize='unicode61 remove_diacritics 0');
             INSERT INTO pages VALUES ('wiki/projects/old-p.md', 'h1', '', 'projects', '[]', '2026-01-01', '2026-06-01', '', '');
             INSERT INTO pages VALUES ('wiki/concepts/old-c.md', 'h2', '', 'concepts', '[]', '2026-01-01', '', '', '');
             INSERT INTO chunks (id, rel, title, heading, text, status, superseded_by) VALUES (1, 'wiki/projects/old-p.md', 'Old P', '', 'temporalwidget note', 'active', '');
             INSERT INTO chunks (id, rel, title, heading, text, status, superseded_by) VALUES (2, 'wiki/concepts/old-c.md', 'Old C', '', 'temporalwidget note', 'active', '');
             INSERT INTO fts (rowid, terms) VALUES (1, 'temporalwidget note');
             INSERT INTO fts (rowid, terms) VALUES (2, 'temporalwidget note');",
        ).unwrap();

        let cfg = json!({
            "tokenizer": "auto",
            "embed": { "enabled": false },
            "search": {
                "recencyDecay": {
                    "enabled": true,
                    "floor": 0.5,
                    "categoryHalfLifeDays": { "projects": 90 }
                }
            }
        });
        let filter = SearchFilter {
            recency_decay: resolve_recency_decay(&cfg),
            today: Some("2026-12-31".into()),
            ..SearchFilter::default()
        };
        let res = run_search(&temp.0, &cfg, "temporalwidget", 5, true, &filter).unwrap();
        let list = res["results"].as_array().unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["rel"], "wiki/concepts/old-c.md");
        assert_eq!(list[1]["rel"], "wiki/projects/old-p.md");
        assert_eq!(list[1]["expired"], true);
        assert_eq!(list[1]["validUntil"], "2026-06-01");
        assert!(parse_iso_date_parts("2026-02-30").is_none());
    }
}
