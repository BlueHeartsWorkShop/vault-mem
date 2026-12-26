import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import * as esbuild from "esbuild";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(PKG_ROOT, "dist");
const TEMPLATE = path.join(PKG_ROOT, "src", "ui", "template.html");
const APP_ENTRY = path.join(PKG_ROOT, "src", "ui", "app.ts");
const MCP_ENTRY = path.join(PKG_ROOT, "src", "mcp-server.ts");
const WEB_ENTRY = path.join(PKG_ROOT, "src", "web-server.ts");

fs.mkdirSync(DIST, { recursive: true });

// 1. Self-contained dashboard HTML
const uiBuild = await esbuild.build({
  entryPoints: [APP_ENTRY],
  bundle: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  minify: true,
});
const uiJs = uiBuild.outputFiles[0].text.replace(/<\/script>/gi, "<\\/script>");
const template = fs.readFileSync(TEMPLATE, "utf8");
const marker = "<!-- APP_SCRIPT -->";
if (!template.includes(marker)) {
  throw new Error(`Missing ${marker} in ${TEMPLATE}`);
}
const html = template.replace(marker, () => `<script>${uiJs}</script>`);
fs.writeFileSync(path.join(DIST, "dashboard.html"), html, "utf8");

// 2. MCP server bundle with shebang banner
const mcpShelfHeader = "#!/usr/bin/env node\n";
await esbuild.build({
  entryPoints: [MCP_ENTRY],
  bundle: true,
  outfile: path.join(DIST, "mcp-server.mjs"),
  format: "esm",
  platform: "node",
  target: ["node22"],
  external: ["node:*"],
  banner: {
    js: mcpShelfHeader + 'import{createRequire}from"module";const require=createRequire(import.meta.url);',
  },
});
// Make mcp-server.mjs executable
fs.chmodSync(path.join(DIST, "mcp-server.mjs"), 0o755);

// 3. Standalone loopback web server bundle with shebang banner
const webShelfHeader = "#!/usr/bin/env node\n";
await esbuild.build({
  entryPoints: [WEB_ENTRY],
  bundle: true,
  outfile: path.join(DIST, "web-server.mjs"),
  format: "esm",
  platform: "node",
  target: ["node22"],
  external: ["node:*"],
  banner: {
    js: webShelfHeader + 'import{createRequire}from"module";const require=createRequire(import.meta.url);',
  },
});
// Make web-server.mjs executable
fs.chmodSync(path.join(DIST, "web-server.mjs"), 0o755);

// 4. Make plugins truly self-contained: copy mcp-server.mjs and dashboard.html into both
const claudeDir = path.join(DIST, "plugins", "claude");
const agyDir = path.join(DIST, "plugins", "antigravity");
const claudeDistDir = path.join(claudeDir, "dist");
const agyDistDir = path.join(agyDir, "dist");
const agyAssetsDir = path.join(agyDir, "assets");
fs.mkdirSync(path.join(claudeDir, ".claude-plugin"), { recursive: true });
fs.mkdirSync(claudeDistDir, { recursive: true });
fs.mkdirSync(agyDistDir, { recursive: true });
fs.mkdirSync(agyAssetsDir, { recursive: true });

// Copy plugin logo for Antigravity
fs.copyFileSync(
  path.join(PKG_ROOT, "assets", "logo.svg"),
  path.join(agyAssetsDir, "logo.svg"),
);

// Copy mcp-server.mjs to both plugin dist dirs
fs.copyFileSync(
  path.join(DIST, "mcp-server.mjs"),
  path.join(claudeDistDir, "mcp-server.mjs"),
);
fs.copyFileSync(
  path.join(DIST, "mcp-server.mjs"),
  path.join(agyDistDir, "mcp-server.mjs"),
);

// Copy dashboard.html to both plugin dist dirs
fs.copyFileSync(
  path.join(DIST, "dashboard.html"),
  path.join(claudeDistDir, "dashboard.html"),
);
fs.copyFileSync(
  path.join(DIST, "dashboard.html"),
  path.join(agyDistDir, "dashboard.html"),
);

// 4a. Claude Code plugin manifests
fs.writeFileSync(
  path.join(claudeDir, ".claude-plugin", "plugin.json"),
  JSON.stringify(
    {
      name: "vault-mem-monitor",
      version: "0.1.4",
      description: "Unified vault-mem Monitor MCP App dashboard.",
      license: "MIT",
    },
    null,
    2,
  ),
  "utf8",
);
// Use ${CLAUDE_PLUGIN_ROOT}/dist/mcp-server.mjs as the arg
fs.writeFileSync(
  path.join(claudeDir, ".mcp.json"),
  JSON.stringify(
    {
      mcpServers: {
        "vault-mem-monitor": {
          command: "node",
          args: ["--no-warnings", "${CLAUDE_PLUGIN_ROOT}/dist/mcp-server.mjs"],
        },
      },
    },
    null,
    2,
  ),
  "utf8",
);
fs.writeFileSync(
  path.join(agyDir, "plugin.json"),
  JSON.stringify(
    {
      name: "vault-mem-monitor",
      displayName: "Vault Mem Monitor",
      version: "0.1.4",
      description: "Unified vault-mem Monitor MCP App dashboard.",
      keywords: ["vault-mem", "obsidian", "rag", "monitor", "mcp-app"],
      logo: "assets/logo.svg",
      suggestedPrompts: [
        "Show current vault-mem health, backlog, and search index status",
        "Open Vault Mem Monitor in the side panel",
      ],
      author: {
        name: "BlueHeartsWorkShop",
      },
    },
    null,
    2,
  ),
  "utf8",
);
fs.writeFileSync(
  path.join(agyDir, "mcp_config.json"),
  JSON.stringify(
    {
      mcpServers: {
        monitor: {
          command: "node",
          args: ["--no-warnings", "${PLUGIN_ROOT}/dist/mcp-server.mjs"],
        },
      },
    },
    null,
    2,
  ),
  "utf8",
);

// 5. Emit library bundle + TypeScript declaration files
await esbuild.build({
  entryPoints: [path.join(PKG_ROOT, "src", "index.ts")],
  bundle: true,
  outfile: path.join(DIST, "index.js"),
  format: "esm",
  platform: "node",
  target: ["node22"],
  external: ["node:*", "@blueheartsworkshop/vault-mem-core", "@modelcontextprotocol/sdk", "zod"],
});
const tscBin = createRequire(import.meta.url).resolve("typescript/bin/tsc");
execFileSync(process.execPath, [tscBin, "-p", "tsconfig.json"], { cwd: PKG_ROOT, stdio: "inherit" });

console.log(
  `Built @blueheartsworkshop/vault-mem-monitor:\n` +
    `  dist/dashboard.html\n` +
    `  dist/mcp-server.mjs\n` +
    `  dist/web-server.mjs\n` +
    `  dist/plugins/{claude,antigravity}/`,
);
