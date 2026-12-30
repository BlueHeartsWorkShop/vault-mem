import fs from "node:fs";
import path from "node:path";
import {
  assertInsideVault,
  formatFrontmatter,
  redact,
  slugify,
  writeAtomically,
} from "@blueheartsworkshop/vault-mem-core";

export function readVaultToc(
  vault: string,
  filter = "",
): {
  filter: string;
  indexExists: boolean;
  recentExists: boolean;
  index: string;
  recent: string;
  text: string;
} {
  const q = filter.trim().toLowerCase();
  if (!fs.lstatSync(vault, { throwIfNoEntry: false })) {
    return {
      filter: q,
      indexExists: false,
      recentExists: false,
      index: "(index.md missing)",
      recent: "",
      text: "(index.md missing)\n\n---",
    };
  }
  const idxPath = assertInsideVault(vault, path.join(vault, "index.md"));
  const recPath = assertInsideVault(vault, path.join(vault, "recent-mem.md"));
  const idxExists = fs.existsSync(idxPath);
  const recExists = fs.existsSync(recPath);
  const idx = idxExists ? fs.readFileSync(idxPath, "utf8") : "(index.md missing)";
  const filtered = idxExists && q
    ? idx
        .split("\n")
        .filter((l) => l.startsWith("## ") || l.toLowerCase().includes(q))
        .join("\n")
    : idx;
  const rec = recExists
    ? fs.readFileSync(recPath, "utf8").split("\n").slice(0, 35).join("\n")
    : "";
  const text = `${filtered.trim()}\n\n---\n\n${rec.trim()}`.trim();
  return {
    filter: q,
    indexExists: idxExists,
    recentExists: recExists,
    index: filtered,
    recent: rec,
    text,
  };
}

export function saveVaultNote(
  vault: string,
  input: { title: string; project?: string; content: string },
): {
  rel: string;
  path: string;
  appended: boolean;
  title: string;
  project: string;
  date: string;
} {
  const project = input.project ?? "general";
  const day = new Date().toISOString().slice(0, 10);
  const cleanTitle = redact(input.title).trim();
  const cleanBody = redact(input.content).trim();
  if (!cleanTitle || !cleanBody) {
    throw new Error("A note requires a non-empty title and content.");
  }
  const cleanProject = redact(project).trim();
  const rel = `raw/remote/${day}-${slugify(cleanTitle)}.md`;
  fs.mkdirSync(vault, { recursive: true });
  const abs = assertInsideVault(vault, path.join(vault, rel));
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const exists = fs.existsSync(abs);
  if (exists) {
    fs.appendFileSync(abs, `\n${cleanBody}\n`, "utf8");
  } else {
    writeAtomically(
      abs,
      `${formatFrontmatter({ title: cleanTitle, project: cleanProject, date: day, source: "vault_note" })}\n${cleanBody}\n`,
      0o644,
    );
  }
  return {
    rel,
    path: abs,
    appended: exists,
    title: cleanTitle,
    project: cleanProject,
    date: day,
  };
}
