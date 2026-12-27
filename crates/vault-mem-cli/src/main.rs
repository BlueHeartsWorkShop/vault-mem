// vault-mem-mcp: native Rust CLI and stdio MCP server for vault-mem.
// Reads the same <vault>/.vault-mem/search.db created by `@blueheartsworkshop/vault-mem-core`.
//
// Commands:
//   vault-mem-mcp            stdio MCP server (default)
//   vault-mem-mcp mcp        same
//   vault-mem-mcp search "<query>" [--k 5] [--json]
//   vault-mem-mcp context    SessionStart hook JSON
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::{self, BufRead, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use unicode_normalization::UnicodeNormalization;

const VERSION: &str = env!("CARGO_PKG_VERSION");
const DEFAULT_EMBED_MODEL: &str = "nomic-embed-text";
const DEFAULT_MIN_SIMILARITY: f64 = 0.42;
const QCACHE_MAX: i64 = 500;
const SUPERSEDED_PENALTY: f64 = 0.35;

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

fn resolve_config_path() -> PathBuf {
    if let Ok(p) = std::env::var("VAULT_MEM_CONFIG") {
        if !p.trim().is_empty() {
            return expand_tilde(p.trim());
        }
    }
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            return expand_tilde(xdg.trim()).join("vault-mem/config.json");
        }
    }
    home_dir().join(".config/vault-mem/config.json")
}

fn read_config() -> Result<Value, String> {
    let cfg_path = resolve_config_path();
    let contents = match std::fs::read_to_string(&cfg_path) {
        Ok(contents) => contents,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(json!({})),
        Err(err) => return Err(format!("Failed to read config {}: {err}", cfg_path.display())),
    };
    serde_json::from_str(&contents)
        .map_err(|err| format!("Failed to parse config {}: {err}", cfg_path.display()))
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

fn run_search(vault: &Path, cfg: &Value, query: &str, k: usize, include_superseded: bool) -> Result<Value, String> {
    let db = open_db(vault)?;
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
    if !qt.is_empty() {
        let fts_query = qt
            .iter()
            .map(|t| format!("\"{}\"", t.replace('"', "")))
            .collect::<Vec<_>>()
            .join(" OR ");
        let mut stmt = db
            .prepare("SELECT rowid FROM fts WHERE fts MATCH ? ORDER BY bm25(fts) LIMIT 30")
            .map_err(|e| e.to_string())?;
        let ids: Vec<i64> = stmt
            .query_map(params![fts_query], |row| row.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
            .collect();
        keyword_hits = ids.len();
        add_rank(&ids);
    }

    let mut vector_used = false;
    let mut vector_error: Option<String> = None;
    let mut sims: HashMap<i64, f64> = HashMap::new();
    let mut best_sim = 0.0_f64;

    if embed_enabled {
        let mut stmt = db
            .prepare("SELECT id, vec FROM chunks WHERE vec IS NOT NULL AND (model IS NULL OR model = '' OR model = ?)")
            .map_err(|e| e.to_string())?;
        let rows: Vec<(i64, Vec<u8>)> = stmt
            .query_map(params![embed_model], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(|e| e.to_string())?
            .filter_map(Result::ok)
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

    for (id, score) in ranked.iter_mut() {
        let status = db
            .query_row("SELECT status FROM chunks WHERE id = ?", params![*id], |r| {
                r.get::<_, Option<String>>(0)
            })
            .optional()
            .map_err(|e| e.to_string())?
            .flatten()
            .unwrap_or_default();
        if matches!(status.trim().to_ascii_lowercase().as_str(), "superseded" | "deprecated") {
            *score *= SUPERSEDED_PENALTY;
        }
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
                let like_pat = format!("%/{base}");
                let wiki_pref = format!("wiki/{with_md}");
                let rep = db
                    .query_row(
                        "SELECT rel, title, heading, text, status, superseded_by FROM chunks \
                         WHERE lower(coalesce(status, 'active')) NOT IN ('superseded', 'deprecated') \
                           AND (rel = ? OR rel = ? OR rel = ? OR rel LIKE ?) \
                         ORDER BY id ASC LIMIT 1",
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
                        results.push(json!({
                            "rel": r_rel,
                            "title": r_title,
                            "heading": r_heading,
                            "text": r_text,
                            "score": rep_score,
                            "followedFrom": rel,
                        }));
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
            "text": text,
            "score": (score * 10000.0).round() / 10000.0,
        });
        if let Some(sim) = sims.get(&id) {
            item["similarity"] = json!((sim * 1000.0).round() / 1000.0);
        }
        if status != "active" && !status.is_empty() {
            item["status"] = json!(status);
        }
        if !superseded_by.is_empty() {
            item["supersededBy"] = json!(superseded_by);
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
    if let Some(err) = vector_error {
        out["vectorError"] = json!(err);
    }
    Ok(out)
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
                                    "k": { "type": "integer", "minimum": 1, "maximum": 15 },
                                    "includeSuperseded": { "type": "boolean" }
                                },
                                "required": ["query"]
                            }
                        }
                    ]
                }
            }),
            "tools/call" => {
                let query = req.pointer("/params/arguments/query").and_then(Value::as_str)
                    .unwrap_or_default().trim();
                let k = req.pointer("/params/arguments/k")
                    .and_then(Value::as_f64)
                    .map_or(5, |k| k.clamp(1.0, 15.0) as usize);
                let include_superseded = req
                    .pointer("/params/arguments/includeSuperseded")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let result = if req.pointer("/params/name").and_then(Value::as_str) != Some("vault_search") {
                    Err("Unknown tool".into())
                } else if query.is_empty() {
                    Err("vault_search requires a non-empty query".into())
                } else {
                    run_search(vault, cfg, query, k, include_superseded)
                };
                match result {
                    Ok(res) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{ "type": "text", "text": serde_json::to_string_pretty(&res).unwrap_or_default() }]
                        }
                    }),
                    Err(err) => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "isError": true,
                            "content": [{ "type": "text", "text": err }]
                        }
                    }),
                }
            }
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
            let mut i = 1;
            while i < args.len() && !args[i].starts_with("--") {
                i += 1;
            }
            let query = args[1..i].join(" ");
            if query.trim().is_empty() {
                eprintln!("Usage: vault-mem-mcp search <query> [--k N] [--json]");
                std::process::exit(1);
            }
            let mut k = 5usize;
            let mut as_json = false;
            let mut include_superseded = true;
            while i < args.len() {
                if args[i] == "--k" {
                    k = args.get(i + 1).and_then(|s| s.parse().ok()).unwrap_or(5);
                    i += 2;
                } else if args[i] == "--json" {
                    as_json = true;
                    i += 1;
                } else if args[i] == "--exclude-superseded" {
                    include_superseded = false;
                    i += 1;
                } else {
                    i += 1;
                }
            }
            match run_search(&vault, &cfg, &query, k, include_superseded) {
                Ok(res) => {
                    if as_json {
                        println!("{}", serde_json::to_string_pretty(&res).unwrap());
                    } else {
                        let mode = res["mode"].as_str().unwrap_or("keyword");
                        let list = res["results"].as_array().cloned().unwrap_or_default();
                        println!("({mode} search, {} results)", list.len());
                        for item in list {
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
                            let replaces_tag = item["followedFrom"]
                                .as_str()
                                .map(|f| format!(" [REPLACES {f}]"))
                                .unwrap_or_default();
                            println!(
                                "\n### {} ({}){}{}\n{}",
                                item["title"].as_str().unwrap_or(""),
                                item["rel"].as_str().unwrap_or(""),
                                stale_tag,
                                replaces_tag,
                                item["text"].as_str().unwrap_or("")
                            );
                        }
                    }
                }
                Err(e) => {
                    eprintln!("{e}");
                    std::process::exit(1);
                }
            }
        }
        Some("context") => {
            println!("{}", json!({ "additionalContext": context_snippet(&vault) }));
        }
        Some(other) => {
            eprintln!("Unknown command: {other}\nUsage: vault-mem-mcp [mcp | search <query> [--k N] [--json] | context]");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
}
