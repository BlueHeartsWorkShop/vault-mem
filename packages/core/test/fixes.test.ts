import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { getMessages } from "../src/i18n/index.js";
import { compile } from "../src/pipeline/compile.js";
import { buildIndex, search } from "../src/search.js";
import { tokenize } from "../src/tokenizer.js";
import { initVault } from "../src/vault.js";

function makeVault(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vm-fix-"));
  initVault(dir, { locale: "en", initGit: false });
  return dir;
}

function snapshot(dir: string): Record<string, string> {
  const files = fs.readdirSync(dir, { recursive: true, encoding: "utf8" });
  return Object.fromEntries(
    files
      .filter((rel) => fs.statSync(path.join(dir, rel)).isFile())
      .map((rel) => [rel, fs.readFileSync(path.join(dir, rel), "utf8")]),
  );
}

describe("compile dry run", () => {
  it("lists pending sources without calling the LLM or writing files", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(path.join(vault, "raw/articles/note.md"), "# Note\n\nPrivate text.\n");
      const before = snapshot(vault);
      let calls = 0;
      const llm = {
        chatJson: async () => {
          calls++;
          throw new Error("LLM must not be called");
        },
      } as never;
      const res = await compile(loadConfig({ vault, configPath: path.join(vault, "none.json") }), {
        dryRun: true,
        llm,
      });
      expect(res).toEqual({
        compiled: ["raw/articles/note.md"], pagesWritten: [], superseded: [], skipped: 0, reviewsQueued: 0,
      });
      expect(calls).toBe(0);
      expect(snapshot(vault)).toEqual(before);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });
});

describe("tokenizer modes", () => {
  const text = "Tauri 설정에서 設定方法";

  it("applies script rules per mode, with auto unchanged", () => {
    const auto = tokenize(text).split(" ");
    expect(auto).toEqual(expect.arrayContaining(["tauri", "k설정", "b설정", "c設定"]));
    expect(tokenize(text, "auto")).toBe(tokenize(text));
    expect(tokenize(text, "en")).toBe("tauri 설정에서 設定方法");
    expect(tokenize(text, "latin")).toBe(tokenize(text, "en"));

    const ko = tokenize(text, "ko").split(" ");
    expect(ko).toContain("k설정");
    expect(ko).not.toContain("c設定");

    const cjk = tokenize(text, "cjk").split(" ");
    expect(cjk).toContain("c設定");
    expect(cjk).toContain("설정에서");
    expect(cjk).not.toContain("k설정");
  });

  it("accepts latin in config", () => {
    const cfg = loadConfig({ tokenizer: "latin", configPath: path.join(os.tmpdir(), "vm-none.json") });
    expect(cfg.tokenizer).toBe("latin");
  });

  it("rebuilds terms for unchanged pages when the mode changes, keeping embeddings", async () => {
    const vault = makeVault();
    try {
      fs.writeFileSync(path.join(vault, "wiki/howto/a.md"), "# A\n\n타임존을 바꾼다\n");
      const embed = { enabled: true, model: "m", embedFn: async (i: string[]) => i.map(() => [1, 0]) };
      const hits = async (mode: "auto" | "en") =>
        (await search(vault, "타임존", { tokenizer: mode })).keywordHits;

      await buildIndex(vault, { embed });
      expect(await hits("auto")).toBe(1);

      const rebuilt = await buildIndex(vault, { tokenizer: "en", embed });
      expect(rebuilt).toMatchObject({ indexed: 0, embedded: 0 });
      expect(await hits("en")).toBe(0);

      await buildIndex(vault, { tokenizer: "auto", embed });
      expect(await hits("auto")).toBe(1);
    } finally {
      fs.rmSync(vault, { recursive: true, force: true });
    }
  });
});

describe("VAULT.md guide", () => {
  it("documents init with --vault", () => {
    for (const locale of ["en", "ko"] as const) {
      const guide = getMessages(locale).vaultGuide;
      expect(guide).toContain("vault-mem init --vault <dir>");
      expect(guide).not.toContain("init [dir]");
    }
  });
});
