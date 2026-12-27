import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateScheduleLabel } from "./types.js";
import type {
  ScheduleInstallOptions,
  SchedulerAdapter,
  SchedulerStatus,
} from "./types.js";

function run(cmd: string, args: string[]): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: "utf8", timeout: 5000 }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        stdout: String(stdout ?? ""),
        stderr: String(stderr ?? ""),
      });
    });
  });
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** Named wrapper so macOS Login Items shows "vault-mem" instead of "node". */
function wrapperPath(): string {
  return path.join(os.homedir(), "Library", "Application Support", "vault-mem", "vault-mem");
}

export class LaunchdScheduler implements SchedulerAdapter {
  readonly backend = "launchd" as const;

  private plistPath(label: string): string {
    return path.join(os.homedir(), "Library", "LaunchAgents", `${validateScheduleLabel(label)}.plist`);
  }

  private get uid(): number {
    return typeof process.getuid === "function" ? process.getuid() : 501;
  }

  async install(options: ScheduleInstallOptions): Promise<{ ok: boolean; message: string }> {
    const plistFile = this.plistPath(options.label);
    const logPath =
      options.logPath ??
      path.join(os.homedir(), "Library", "Logs", "vault-mem", "tick.log");
    fs.mkdirSync(path.dirname(plistFile), { recursive: true });
    fs.mkdirSync(path.dirname(logPath), { recursive: true });

    const wrapper = wrapperPath();
    const execLine = [options.command, ...options.args].map(shellQuote).join(" ");
    fs.mkdirSync(path.dirname(wrapper), { recursive: true });
    fs.writeFileSync(wrapper, `#!/bin/sh\nexec ${execLine}\n`, "utf8");
    fs.chmodSync(wrapper, 0o755);

    const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${xmlEscape(options.label)}</string>
  <key>ProgramArguments</key><array>
    <string>${xmlEscape(wrapper)}</string>
  </array>
  <key>ProcessType</key><string>Background</string>
  <key>StartInterval</key><integer>${Math.max(60, Math.round(options.intervalSeconds))}</integer>
  <key>LowPriorityIO</key><true/>
  <key>StandardOutPath</key><string>${xmlEscape(logPath)}</string>
  <key>StandardErrorPath</key><string>${xmlEscape(logPath)}</string>
</dict></plist>
`;
    fs.writeFileSync(plistFile, plist, "utf8");
    await run("launchctl", ["bootout", `gui/${this.uid}/${options.label}`]);
    const res = await run("launchctl", ["bootstrap", `gui/${this.uid}`, plistFile]);
    return {
      ok: res.ok,
      message: res.ok
        ? `Installed launchd job ${options.label} (every ${options.intervalSeconds}s)`
        : `Failed to bootstrap launchd job: ${res.stderr.trim()}`,
    };
  }

  async uninstall(label: string): Promise<{ ok: boolean; message: string }> {
    const plistFile = this.plistPath(label);
    const hasPlist = fs.existsSync(plistFile);
    if (hasPlist) {
      await run("launchctl", ["bootout", `gui/${this.uid}/${label}`]);
      fs.unlinkSync(plistFile);
    }
    try {
      fs.rmSync(wrapperPath(), { force: true });
    } catch {
      // Best effort: a leftover wrapper is harmless.
    }
    return {
      ok: true,
      message: hasPlist
        ? `Removed launchd job ${label}`
        : `No launchd plist found for ${label}`,
    };
  }

  async status(label: string): Promise<SchedulerStatus> {
    validateScheduleLabel(label);
    const res = await run("launchctl", ["print", `gui/${this.uid}/${label}`]);
    const text = `${res.stdout}\n${res.stderr}`;
    if (!res.ok) {
      return {
        platform: process.platform,
        backend: this.backend,
        label,
        loaded: false,
        state: "unloaded",
        runs: 0,
        lastExitCode: null,
      };
    }
    const stateMatch = /^\s*state\s*=\s*(.+)$/m.exec(text);
    const runsMatch = /^\s*runs\s*=\s*(\d+)/m.exec(text);
    const exitMatch = /^\s*last exit code\s*=\s*(-?\d+)/m.exec(text);
    return {
      platform: process.platform,
      backend: this.backend,
      label,
      loaded: true,
      state: stateMatch ? stateMatch[1].trim() : "unknown",
      runs: runsMatch ? Number(runsMatch[1]) : 0,
      lastExitCode: exitMatch ? Number(exitMatch[1]) : null,
    };
  }
}
