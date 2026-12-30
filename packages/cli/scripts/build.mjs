import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(PKG_ROOT, "..", "..");
const DIST = path.join(PKG_ROOT, "dist");
const CORE_DIR = path.join(REPO_ROOT, "packages", "core");
const MONITOR_DIR = path.join(REPO_ROOT, "packages", "monitor");

const { version } = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
const DISPLAY_NAME = "Vault Mem";
const DESCRIPTION =
  "Unified vault-mem MCP server (hybrid search, index, notes) and Vault Mem Monitor dashboard.";

const writeJson = (file, value) =>
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

// 1. CLI bundle
await esbuild.build({
  entryPoints: [path.join(PKG_ROOT, "src", "cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["node:*"],
  outfile: path.join(DIST, "cli.mjs"),
  banner: {
    js: '#!/usr/bin/env node\nimport{createRequire}from"module";const require=createRequire(import.meta.url);',
  },
});

// 2. Unified MCP server bundle (knowledge tools + monitor UI tools + dashboard resource)
await esbuild.build({
  entryPoints: [path.join(PKG_ROOT, "src", "mcp-bin.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["node:*"],
  outfile: path.join(DIST, "mcp-server.mjs"),
  banner: {
    js: '#!/usr/bin/env node\nimport{createRequire}from"module";const require=createRequire(import.meta.url);',
  },
});

// 3. Self-contained core library bundle + types for `@blueheartsworkshop/vault-mem/core`
await esbuild.build({
  entryPoints: [path.join(CORE_DIR, "src", "index.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["node:*"],
  outfile: path.join(DIST, "core.mjs"),
  banner: {
    js: 'import{createRequire}from"module";const require=createRequire(import.meta.url);',
  },
});

const coreDts = path.join(CORE_DIR, "dist", "index.d.ts");
if (!fs.existsSync(coreDts)) {
  throw new Error(`Missing core declarations at ${coreDts}. Build packages/core first.`);
}
fs.copyFileSync(coreDts, path.join(DIST, "core.d.ts"));

// 4. Monitor dashboard HTML + loopback web server
const monitorDistHtml = path.join(MONITOR_DIR, "dist", "dashboard.html");
if (!fs.existsSync(monitorDistHtml)) {
  throw new Error(`Missing monitor dashboard at ${monitorDistHtml}. Build packages/monitor first.`);
}
fs.copyFileSync(monitorDistHtml, path.join(DIST, "dashboard.html"));

const monitorWebServer = path.join(MONITOR_DIR, "dist", "web-server.mjs");
if (!fs.existsSync(monitorWebServer)) {
  throw new Error(`Missing monitor web server at ${monitorWebServer}. Build packages/monitor first.`);
}
fs.copyFileSync(monitorWebServer, path.join(DIST, "web-server.mjs"));

for (const binFile of ["cli.mjs", "mcp-server.mjs", "web-server.mjs"]) {
  try {
    fs.chmodSync(path.join(DIST, binFile), 0o755);
  } catch {
    // Windows does not use POSIX execute bits.
  }
}

// 5. Self-contained unified plugin bundles: dist/plugins/{antigravity,claude,codex,orca}/
const logoSrc = path.join(MONITOR_DIR, "assets", "logo.svg");
const skillSrc = path.join(PKG_ROOT, "assets", "SKILL.md");

function stagePlugin(name, bundles) {
  const dir = path.join(DIST, "plugins", name);
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  fs.mkdirSync(path.join(dir, "skills", "vault-mem"), { recursive: true });
  for (const bundle of bundles) {
    fs.copyFileSync(path.join(DIST, bundle), path.join(dir, "dist", bundle));
  }
  fs.copyFileSync(logoSrc, path.join(dir, "assets", "logo.svg"));
  fs.copyFileSync(skillSrc, path.join(dir, "skills", "vault-mem", "SKILL.md"));
  return dir;
}

// 5a. Antigravity
const agyDir = stagePlugin("antigravity", ["mcp-server.mjs", "dashboard.html"]);
writeJson(path.join(agyDir, "plugin.json"), {
  name: "vault-mem",
  displayName: DISPLAY_NAME,
  version,
  description: DESCRIPTION,
  keywords: ["vault-mem", "obsidian", "rag", "memory", "monitor", "mcp-app"],
  logo: "assets/logo.svg",
  suggestedPrompts: [
    "Search my vault-mem notes for past decisions",
    `Open ${DISPLAY_NAME} Console in the side panel`,
  ],
  author: {
    name: "BlueHeartsWorkShop",
  },
});
writeJson(path.join(agyDir, "mcp_config.json"), {
  mcpServers: {
    "vault-mem": {
      command: "node",
      args: ["--no-warnings", "${PLUGIN_ROOT}/dist/mcp-server.mjs"],
    },
  },
});

// 5b. Claude Code
const claudeDir = stagePlugin("claude", ["mcp-server.mjs", "dashboard.html"]);
fs.mkdirSync(path.join(claudeDir, ".claude-plugin"), { recursive: true });
writeJson(path.join(claudeDir, ".claude-plugin", "plugin.json"), {
  name: "vault-mem",
  displayName: DISPLAY_NAME,
  version,
  description: DESCRIPTION,
  license: "MIT",
});
writeJson(path.join(claudeDir, ".mcp.json"), {
  mcpServers: {
    "vault-mem": {
      command: "node",
      args: ["--no-warnings", "${CLAUDE_PLUGIN_ROOT}/dist/mcp-server.mjs"],
    },
  },
});

// 5c. Codex App
const codexDir = stagePlugin("codex", ["mcp-server.mjs", "dashboard.html"]);
const relativeServers = {
  "vault-mem": { command: "node", args: ["--no-warnings", "./dist/mcp-server.mjs"] },
};
const codexInterface = {
  displayName: DISPLAY_NAME,
  shortDescription: DESCRIPTION,
  developerName: "BlueHeartsWorkShop",
  logo: "./assets/logo.svg",
};
const codexManifest = {
  name: "vault-mem",
  version,
  description: DESCRIPTION,
  license: "MIT",
  author: { name: "BlueHeartsWorkShop" },
};
writeJson(path.join(codexDir, "plugin.json"), {
  ...codexManifest,
  displayName: DISPLAY_NAME,
  mcpServers: relativeServers,
  extensions: { "com.openai": { interface: codexInterface } },
});
fs.mkdirSync(path.join(codexDir, ".codex-plugin"), { recursive: true });
writeJson(path.join(codexDir, ".codex-plugin", "plugin.json"), {
  ...codexManifest,
  mcpServers: "./mcp.json",
  interface: codexInterface,
});
writeJson(path.join(codexDir, "mcp.json"), { mcpServers: relativeServers });

// 5d. Orca
const orcaDir = stagePlugin("orca", ["mcp-server.mjs", "dashboard.html", "web-server.mjs"]);
writeJson(path.join(orcaDir, "orca-mcp.json"), { mcpServers: relativeServers });
fs.writeFileSync(
  path.join(orcaDir, "README.md"),
  `# ${DISPLAY_NAME} for Orca

## Built-in browser panel

1. Run \`vault-mem monitor\` in an Orca terminal.
2. Open http://127.0.0.1:4173 in Orca's built-in browser panel.

## MCP

Merge \`orca-mcp.json\` into your MCP client configuration. Replace
\`./dist/mcp-server.mjs\` with the absolute path of that file on your machine,
unless the client starts the server from this directory.
`,
  "utf8",
);

console.log(
  `Built unified @blueheartsworkshop/vault-mem v${version}:\n` +
    `  dist/cli.mjs\n` +
    `  dist/mcp-server.mjs (unified knowledge + monitor UI)\n` +
    `  dist/core.mjs + dist/core.d.ts\n` +
    `  dist/dashboard.html + dist/web-server.mjs\n` +
    `  dist/plugins/{antigravity,claude,codex,orca}/`,
);
