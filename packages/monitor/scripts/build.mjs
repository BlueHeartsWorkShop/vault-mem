import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import * as esbuild from "esbuild";

const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(PKG_ROOT, "dist");
const TEMPLATE = path.join(PKG_ROOT, "src", "ui", "template.html");
const APP_ENTRY = path.join(PKG_ROOT, "src", "ui", "main.tsx");
const MCP_ENTRY = path.join(PKG_ROOT, "src", "mcp-bin.ts");
const WEB_ENTRY = path.join(PKG_ROOT, "src", "web-bin.ts");

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

const { version } = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "package.json"), "utf8"));
const DISPLAY_NAME = "Vault Mem Console";
const DESCRIPTION = `${DISPLAY_NAME}: unified vault-mem MCP App dashboard.`;
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");

// 1. Self-contained dashboard HTML (React 19 + Astryx prebuilt CSS inlined)
const uiBuild = await esbuild.build({
  entryPoints: [APP_ENTRY],
  bundle: true,
  write: false,
  outdir: path.join(DIST, "__ui_tmp"),
  entryNames: "app",
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
const jsFile = uiBuild.outputFiles.find((f) => f.path.endsWith(".js"));
const cssFile = uiBuild.outputFiles.find((f) => f.path.endsWith(".css"));
if (!jsFile) {
  throw new Error("esbuild did not produce a JS bundle for dashboard UI");
}
const uiJs = jsFile.text.replace(/<\/script>/gi, "<\\/script>");
const uiCss = (cssFile ? cssFile.text : "").replace(/<\/style>/gi, "<\\/style>");
const template = fs.readFileSync(TEMPLATE, "utf8");
const styleMarker = "<!-- APP_STYLE -->";
const scriptMarker = "<!-- APP_SCRIPT -->";
if (!template.includes(styleMarker)) {
  throw new Error(`Missing ${styleMarker} in ${TEMPLATE}`);
}
if (!template.includes(scriptMarker)) {
  throw new Error(`Missing ${scriptMarker} in ${TEMPLATE}`);
}
const html = template
  .replace(styleMarker, () => `<style>${uiCss}</style>`)
  .replace(scriptMarker, () => `<script>${uiJs}</script>`);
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
// Make mcp-server.mjs executable (no-op on Windows)
try { fs.chmodSync(path.join(DIST, "mcp-server.mjs"), 0o755); } catch {}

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
// Make web-server.mjs executable (no-op on Windows)
try { fs.chmodSync(path.join(DIST, "web-server.mjs"), 0o755); } catch {}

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
writeJson(path.join(claudeDir, ".claude-plugin", "plugin.json"), {
  name: "vault-mem-monitor",
  displayName: DISPLAY_NAME,
  version,
  description: DESCRIPTION,
  license: "MIT",
});
// Use ${CLAUDE_PLUGIN_ROOT}/dist/mcp-server.mjs as the arg
writeJson(path.join(claudeDir, ".mcp.json"), {
  mcpServers: {
    "vault-mem-monitor": {
      command: "node",
      args: ["--no-warnings", "${CLAUDE_PLUGIN_ROOT}/dist/mcp-server.mjs"],
    },
  },
});

// 4b. Antigravity plugin manifests
writeJson(path.join(agyDir, "plugin.json"), {
  name: "vault-mem-monitor",
  displayName: DISPLAY_NAME,
  version,
  description: DESCRIPTION,
  keywords: ["vault-mem", "obsidian", "rag", "monitor", "mcp-app"],
  logo: "assets/logo.svg",
  suggestedPrompts: [
    "Show current vault-mem health, backlog, and search index status",
    `Open ${DISPLAY_NAME} in the side panel`,
  ],
  author: {
    name: "BlueHeartsWorkShop",
  },
});
writeJson(path.join(agyDir, "mcp_config.json"), {
  mcpServers: {
    monitor: {
      command: "node",
      args: ["--no-warnings", "${PLUGIN_ROOT}/dist/mcp-server.mjs"],
    },
  },
});

/** Copy built bundles (and the logo) into a self-contained plugin directory. */
function stagePlugin(name, bundles) {
  const dir = path.join(DIST, "plugins", name);
  fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  for (const bundle of bundles) fs.copyFileSync(path.join(DIST, bundle), path.join(dir, "dist", bundle));
  fs.copyFileSync(path.join(PKG_ROOT, "assets", "logo.svg"), path.join(dir, "assets", "logo.svg"));
  return dir;
}

// 4c. Codex App: portable plugin.json, plus the .codex-plugin compatibility manifest
const codexDir = stagePlugin("codex", ["mcp-server.mjs", "dashboard.html"]);
const relativeServers = {
  "vault-mem-monitor": { command: "node", args: ["--no-warnings", "./dist/mcp-server.mjs"] },
};
const codexInterface = {
  displayName: DISPLAY_NAME,
  shortDescription: DESCRIPTION,
  developerName: "BlueHeartsWorkShop",
  logo: "./assets/logo.svg",
};
const codexManifest = {
  name: "vault-mem-monitor",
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

// 4d. Orca: MCP config plus the web server for the built-in browser panel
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
execFileSync(
  process.execPath,
  [
    tscBin,
    "-p",
    "tsconfig.json",
    "--emitDeclarationOnly",
    "--noEmit",
    "false",
    "--declarationMap",
    "false",
    "--sourceMap",
    "false",
  ],
  { cwd: PKG_ROOT, stdio: "inherit" },
);

console.log(
  `Built @blueheartsworkshop/vault-mem-monitor:\n` +
    `  dist/dashboard.html\n` +
    `  dist/mcp-server.mjs\n` +
    `  dist/web-server.mjs\n` +
    `  dist/plugins/{claude,antigravity,codex,orca}/`,
);
