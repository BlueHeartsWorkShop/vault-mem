import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  acquireJobLock,
  createEmbedProvider,
  createLlmProvider,
  expandTilde,
  getDbStats,
  getScheduler,
  listUncompiledSources,
  listPendingReviews,
  loadConfig,
  loadIgnorePatterns,
  parseFrontmatter,
  readEvents,
  readJobLock,
  readStatus,
  runNightly,
  search,
  sync,
  lint,
  walkMarkdown,
  type DbStats,
  type JobLockStatus,
  type Locale,
  type PipelineEvent,
  type ProviderHealth,
  type RuntimeStatus,
  type SchedulerStatus,
  type SearchResponse,
  type VaultMemConfig,
} from "@blueheartsworkshop/vault-mem-core";
import { collectPendingTurns } from "@blueheartsworkshop/vault-mem-core";

export interface VaultMonitorGitStatus {
  isRepo: boolean;
  branch: string;
  dirtyCount: number;
  commits: Array<{ hash: string; date?: string; subject: string }>;
}

export interface VaultMonitorStats {
  wikiTotal: number;
  superseded: number;
  categories: Record<string, number>;
  rawTotal: number;
  uncompiledCount: number;
  uncompiledSample: string[];
  pendingTurns: number;
}

export interface VaultMonitorStatus {
  generatedAt: string;
  locale: Locale;
  vaultPath: string;
  health: "ok" | "warn" | "error";
  llm: ProviderHealth;
  embed: ProviderHealth | null;
  models: { llm: string; embed: string | null };
  scheduler: SchedulerStatus;
  jobLock: JobLockStatus;
  runtime: RuntimeStatus;
  vault: VaultMonitorStats;
  searchDb: DbStats;
  git: VaultMonitorGitStatus;
  events: PipelineEvent[];
  recentEvents: PipelineEvent[];
  pendingReviews: number;
  supersededPages: number;
}

export const ALLOWED_MONITOR_ACTIONS = new Set([
  "sync",
  "index",
  "lint",
  "nightly",
]);

function execText(
  cmd: string,
  args: string[],
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: "utf8", timeout: 4000 }, (err, stdout) => {
      resolve({ ok: !err, stdout: String(stdout ?? "").trim() });
    });
  });
}

async function readGitStatus(vaultPath: string): Promise<VaultMonitorGitStatus> {
  if (!fs.existsSync(path.join(vaultPath, ".git"))) {
    return { isRepo: false, branch: "-", dirtyCount: 0, commits: [] };
  }
  const [branchRes, dirtyRes, logRes] = await Promise.all([
    execText("git", ["-C", vaultPath, "rev-parse", "--abbrev-ref", "HEAD"]),
    execText("git", ["-C", vaultPath, "status", "--porcelain"]),
    execText("git", [
      "-C",
      vaultPath,
      "log",
      "-n",
      "10",
      "--pretty=format:%h%x09%cI%x09%s",
    ]),
  ]);
  const dirtyCount = dirtyRes.stdout
    ? dirtyRes.stdout.split(/\r?\n/).filter(Boolean).length
    : 0;
  const commits = logRes.stdout
    ? logRes.stdout
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => {
          const [hash = "", date = "", ...rest] = line.split("\t");
          return { hash, date, subject: rest.join("\t") };
        })
    : [];
  return {
    isRepo: true,
    branch: branchRes.ok ? branchRes.stdout || "main" : "-",
    dirtyCount,
    commits,
  };
}

function readVaultStats(cfg: VaultMemConfig, vaultPath: string): VaultMonitorStats {
  const categories: Record<string, number> = {
    howto: 0,
    concepts: 0,
    projects: 0,
    decisions: 0,
    queries: 0,
    other: 0,
  };
  const ignore = loadIgnorePatterns(vaultPath);
  const wikiFiles = walkMarkdown(path.join(vaultPath, "wiki"), vaultPath, ignore);
  let superseded = 0;

  for (const rel of wikiFiles) {
    const cat = rel.split("/")[1] || "other";
    if (cat in categories) categories[cat] += 1;
    else categories.other += 1;

    try {
      const raw = fs.readFileSync(path.join(vaultPath, rel), "utf8");
      const { data } = parseFrontmatter(raw);
      if (["superseded", "deprecated"].includes((data.status || "").trim().toLowerCase())) {
        superseded += 1;
      }
    } catch {}
  }

  const rawFiles = walkMarkdown(path.join(vaultPath, "raw"), vaultPath, ignore);
  let uncompiledCount = 0;
  let uncompiledSample: string[] = [];
  try {
    const uncompiled = listUncompiledSources({ ...cfg, vault: vaultPath });
    uncompiledCount = uncompiled.length;
    uncompiledSample = uncompiled.slice(0, 12);
  } catch {}
  let pendingTurns = 0;
  try {
    pendingTurns = collectPendingTurns({ ...cfg, vault: vaultPath }).length;
  } catch {}

  return {
    wikiTotal: wikiFiles.length,
    superseded,
    categories,
    rawTotal: rawFiles.length,
    uncompiledCount,
    uncompiledSample,
    pendingTurns,
  };
}

export async function getVaultStatus(
  overrides?: Partial<VaultMemConfig> & { configPath?: string },
): Promise<VaultMonitorStatus> {
  const rawCfg = loadConfig(overrides);
  const vaultPath = path.resolve(expandTilde(rawCfg.vault));
  const cfg: VaultMemConfig = { ...rawCfg, vault: vaultPath };

  const llmProvider = createLlmProvider(cfg);
  const embedProvider = createEmbedProvider(cfg);
  const schedulerAdapter = getScheduler();

  const [llm, embed, scheduler, git] = await Promise.all([
    llmProvider.health(),
    embedProvider ? embedProvider.health() : Promise.resolve(null),
    schedulerAdapter.status(cfg.scheduler.label),
    readGitStatus(vaultPath),
  ]);

  const jobLock = readJobLock(vaultPath);
  const runtime = readStatus(vaultPath);
  const vault = readVaultStats(cfg, vaultPath);
  const searchDb = getDbStats(vaultPath);
  const events = readEvents(vaultPath, 20);

  let health: "ok" | "warn" | "error" = "ok";
  if (runtime.lastError && !jobLock.active) {
    health = "error";
  } else if (!llm.online || !llm.modelReachable || jobLock.stale) {
    health = "warn";
  }

  return {
    generatedAt: new Date().toISOString(),
    locale: cfg.locale,
    vaultPath,
    health,
    llm,
    embed,
    models: {
      llm: (llm.chain?.find((node) => node.online && node.modelReachable && !node.onCooldown)
        ?? llm.chain?.find((node) => node.online && node.modelReachable)
        ?? llm.chain?.find((node) => node.online))?.model ?? llmProvider.model,
      embed: embedProvider ? embedProvider.model : null,
    },
    scheduler,
    jobLock,
    runtime,
    vault,
    searchDb,
    git,
    events,
    recentEvents: events,
    pendingReviews: listPendingReviews(cfg).length,
    supersededPages: vault.superseded,
  };
}

export async function runMonitorAction(
  action: string,
  overrides?: Partial<VaultMemConfig> & { configPath?: string },
): Promise<{ ok: boolean; busy?: boolean; action: string; message: string }> {
  if (!ALLOWED_MONITOR_ACTIONS.has(action)) {
    return {
      ok: false,
      action,
      message: `Action not allowed: ${action}`,
    };
  }
  const rawCfg = loadConfig(overrides);
  const vaultPath = path.resolve(expandTilde(rawCfg.vault));
  const cfg: VaultMemConfig = { ...rawCfg, vault: vaultPath };

  const lock = readJobLock(vaultPath);
  if (lock.active) {
    return {
      ok: false,
      busy: true,
      action,
      message: `Another job (${lock.command}, PID ${lock.pid}, ${lock.elapsedSec}s) is already running.`,
    };
  }

  if (action === "sync" || action === "index" || action === "lint") {
    const acquired = acquireJobLock(vaultPath, action);
    if (!acquired) {
      const current = readJobLock(vaultPath);
      return {
        ok: false,
        busy: true,
        action,
        message: current.active
          ? `Another job (${current.command}, PID ${current.pid}, ${current.elapsedSec}s) is already running.`
          : "Another vault-mem job is already running.",
      };
    }
    try {
      if (action === "lint") {
        const rep = lint(cfg, { writeReport: true });
        return {
          ok: true,
          action,
          message: `lint done (${rep.totalPages} pages, ${rep.brokenLinks.length} broken, ${rep.orphanPages.length} orphans)`,
        };
      }
      const res = await sync(cfg);
      if (res.git.error) {
        return {
          ok: false,
          action,
          message: res.git.error,
        };
      }
      return {
        ok: true,
        action,
        message: `${action} done (${res.index.total} pages, ${res.index.indexed} indexed, ${res.index.totalChunks} chunks)`,
      };
    } finally {
      acquired.release();
    }
  }

  const nightlyRes = await runNightly(cfg);
  return {
    ok: nightlyRes.ok,
    ...(nightlyRes.busy ? { busy: true } : {}),
    action,
    message: nightlyRes.message,
  };
}

export async function searchMonitorVault(
  query: string,
  k = 5,
  overrides?: Partial<VaultMemConfig> & { configPath?: string },
  includeSuperseded = true,
): Promise<{ ok: boolean; query: string; response?: SearchResponse; error?: string } & Partial<SearchResponse>> {
  const q = String(query || "").trim();
  if (!q) return { ok: false, query: "", error: "Query is required." };
  const rawCfg = loadConfig(overrides);
  const vaultPath = path.resolve(expandTilde(rawCfg.vault));
  const cfg: VaultMemConfig = { ...rawCfg, vault: vaultPath };
  const embedProvider = createEmbedProvider(cfg);

  try {
    const response = await search(vaultPath, q, {
      k: Math.max(1, Math.min(15, Math.round(k))),
      includeSuperseded,
      tokenizer: cfg.tokenizer,
      minSimilarity: cfg.embed.minSimilarity,
      embed: embedProvider
        ? {
            enabled: true,
            model: embedProvider.model,
            embedFn: (inputs) => embedProvider.embed(inputs),
          }
        : undefined,
    });
    return { ok: true, query: q, response, ...response };
  } catch (err) {
    return {
      ok: false,
      query: q,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function formatLocalTime(iso: string | null | undefined, locale: Locale = "en"): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat(locale === "ko" ? "ko-KR" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(d);
}

export function formatMarkdownSummary(
  status: VaultMonitorStatus,
  locale: Locale = status.locale,
): string {
  const m =
    locale === "ko"
      ? {
          title: "Vault Mem 모니터",
          running: "실행 중",
          previousFailure: "이전 실행 실패 (복구 진행 중)",
          recentError: "최근 오류",
          serviceSection: "1. 서비스 & 모델 상태",
          vaultSection: "2. 볼트 · 대기열 · 검색 인덱스",
          recentActivity: "3. 최근 활동",
          colItem: "항목",
          colStatus: "상태",
          colDetail: "상세",
          colValue: "수치",
          online: "온라인",
          offline: "오프라인",
          modelMissing: "모델 없음",
          cooldown: "재시도 대기",
          primary: "기본",
          fallback: "대체",
          llmChain: "LLM 엔드포인트",
          active: "활성",
          idle: "대기",
          staleLock: "오래된 락 감지",
          unloaded: "미등록",
          provider: "LLM 프로바이더",
          embedding: "임베딩",
          scheduler: "스케줄러",
          jobLock: "job.lock",
          schedule: "스케줄",
          wikiPages: "위키 페이지",
          sourcesQueue: "원본 / 대기열",
          searchDb: "search.db",
          git: "Git",
          superseded: "대체됨",
          uncompiled: "미컴파일",
          pendingTurns: "미승격 턴",
        }
      : {
          title: "Vault Mem Monitor",
          running: "Running",
          previousFailure: "Previous failure (recovery in progress)",
          recentError: "Recent error",
          serviceSection: "1. Services & Models",
          vaultSection: "2. Vault, Queue & Search Index",
          recentActivity: "3. Recent Activity",
          colItem: "Item",
          colStatus: "Status",
          colDetail: "Detail",
          colValue: "Value",
          online: "Online",
          offline: "Offline",
          modelMissing: "Model missing",
          cooldown: "Cooldown",
          primary: "Primary",
          fallback: "Fallback",
          llmChain: "LLM endpoints",
          active: "Active",
          idle: "Idle",
          staleLock: "Stale lock detected",
          unloaded: "Not registered",
          provider: "LLM Provider",
          embedding: "Embeddings",
          scheduler: "Scheduler",
          jobLock: "Job Lock",
          schedule: "Schedule",
          wikiPages: "Wiki Pages",
          sourcesQueue: "Sources / Queue",
          searchDb: "search.db",
          git: "Git",
          superseded: "superseded",
          uncompiled: "uncompiled",
          pendingTurns: "pending turns",
        };
  const lines: string[] = [`## ${m.title}`, ""];

  if (status.jobLock.active) {
    lines.push(
      `> ${m.running}: **${status.jobLock.command}** (PID ${status.jobLock.pid}, ${status.jobLock.elapsedSec}s)`,
      "",
    );
  }
  if (status.runtime.lastError) {
    const ts = formatLocalTime(status.runtime.lastError.timestamp, locale);
    const label = status.jobLock.active ? m.previousFailure : m.recentError;
    lines.push(
      `> ${label} (${ts}): \`${status.runtime.lastError.message.slice(0, 180)}\``,
      "",
    );
  }

  lines.push(`### ${m.serviceSection}`);
  lines.push(`| ${m.colItem} | ${m.colStatus} | ${m.colDetail} |`);
  lines.push("| :--- | :--- | :--- |");
  const providerState = (health: ProviderHealth) =>
    !health.online ? m.offline : health.modelReachable ? m.online : m.modelMissing;
  lines.push(
    `| ${m.provider} | **${providerState(status.llm)}** | \`${status.llm.provider}\` · \`${status.llm.modelReachable ? "OK" : "MISSING"}\` |`,
  );
  const chain = status.llm.chain;
  if (chain && chain.length > 1) {
    const nodes = chain.map((node) => {
      const id = node.id.replace(/[\r\n]+/g, " ").replace(/\|/g, "\\|");
      const label = node.id === node.role ? m[node.role] : `${id} (${m[node.role]})`;
      const state = node.online && !node.modelReachable ? m.modelMissing
        : node.onCooldown ? m.cooldown : node.online ? m.online : m.offline;
      return `${label} · ${state}`;
    });
    lines.push(`| ${m.llmChain} | | ${nodes.join(", ")} |`);
  }
  if (status.embed) {
    lines.push(
      `| ${m.embedding} | **${providerState(status.embed)}** | \`${status.embed.provider}\` · \`${status.embed.modelReachable ? "OK" : "MISSING"}\` |`,
    );
  }
  lines.push(
    `| ${m.scheduler} (\`${status.scheduler.backend}\`) | **${status.scheduler.loaded ? m.active : m.unloaded}** | ${status.scheduler.state} |`,
  );
  lines.push(
    `| ${m.jobLock} | ${status.jobLock.active ? `**${m.running}**` : m.idle} | ${status.jobLock.active ? `${status.jobLock.command} (PID ${status.jobLock.pid})` : status.jobLock.stale ? m.staleLock : m.idle} |`,
  );
  lines.push(
    `| ${m.schedule} | nightly ${status.runtime.schedule.nightly.day || "-"} (${status.runtime.schedule.nightly.tries}) | weekly ${status.runtime.schedule.weekly.day || "-"} (${status.runtime.schedule.weekly.tries}) |`,
  );
  lines.push("");

  const dbMb = (status.searchDb.bytes / (1024 * 1024)).toFixed(2);
  lines.push(`### ${m.vaultSection}`);
  lines.push(`| ${m.colItem} | ${m.colValue} |`);
  lines.push("| :--- | :--- |");
  lines.push(
    `| ${m.wikiPages} | **${status.vault.wikiTotal}** (${m.superseded}: ${status.vault.superseded}) |`,
  );
  lines.push(
    `| ${m.sourcesQueue} | raw ${status.vault.rawTotal} · **${m.uncompiled}: ${status.vault.uncompiledCount}** · **${m.pendingTurns}: ${status.vault.pendingTurns}** |`,
  );
  lines.push(
    `| \`${m.searchDb}\` | ${dbMb} MB · pages ${status.searchDb.pages} · chunks ${status.searchDb.chunks} (vec ${status.searchDb.embeddedChunks}) · schema v${status.searchDb.schemaVersion} |`,
  );
  lines.push(
    `| ${m.git} | \`${status.git.branch}\` · dirty **${status.git.dirtyCount}**${status.git.commits[0] ? ` · \`${status.git.commits[0].hash}\` ${status.git.commits[0].subject}` : ""} |`,
  );

  if (status.events.length > 0) {
    lines.push("", `### ${m.recentActivity}`);
    for (const ev of status.events.slice(0, 5)) {
      lines.push(`- [${ev.level}] ${formatLocalTime(ev.timestamp, locale)} **${ev.job}**: ${ev.message}`);
    }
  }

  return lines.join("\n");
}
