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

function unitDir(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  return path.join(xdg || path.join(os.homedir(), ".config"), "systemd", "user");
}

export class SystemdScheduler implements SchedulerAdapter {
  readonly backend = "systemd" as const;

  async install(options: ScheduleInstallOptions): Promise<{ ok: boolean; message: string }> {
    const unit = validateScheduleLabel(options.label);
    const argv = [options.command, ...options.args];
    if (argv.some((arg) => /[\r\n]/.test(arg))) {
      throw new Error("Scheduler command and arguments must be single-line strings");
    }
    const dir = unitDir();
    fs.mkdirSync(dir, { recursive: true });
    const execStart = argv
      .map((arg) => `"${arg.replace(/["\\]/g, "\\$&").replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`)
      .join(" ");
    const minutes = Math.max(1, Math.round(options.intervalSeconds / 60));

    fs.writeFileSync(
      path.join(dir, `${unit}.service`),
      `[Unit]\nDescription=vault-mem scheduled tick\n\n[Service]\nType=oneshot\nExecStart=${execStart}\n`,
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, `${unit}.timer`),
      `[Unit]\nDescription=Run vault-mem tick every ${minutes}m\n\n[Timer]\nOnBootSec=2min\nOnUnitActiveSec=${minutes}min\nPersistent=true\n\n[Install]\nWantedBy=timers.target\n`,
      "utf8",
    );

    await run("systemctl", ["--user", "daemon-reload"]);
    const res = await run("systemctl", ["--user", "enable", "--now", "--", `${unit}.timer`]);
    return {
      ok: res.ok,
      message: res.ok
        ? `Installed systemd user timer ${unit}.timer (every ${minutes}m)`
        : `Failed to enable systemd timer: ${res.stderr.trim()}`,
    };
  }

  async uninstall(label: string): Promise<{ ok: boolean; message: string }> {
    const unit = validateScheduleLabel(label);
    const dir = unitDir();
    await run("systemctl", ["--user", "disable", "--now", "--", `${unit}.timer`]);
    for (const ext of [".service", ".timer"]) {
      const f = path.join(dir, `${unit}${ext}`);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    await run("systemctl", ["--user", "daemon-reload"]);
    return { ok: true, message: `Removed systemd user timer ${unit}.timer` };
  }

  async status(label: string): Promise<SchedulerStatus> {
    const unit = validateScheduleLabel(label);
    const res = await run("systemctl", ["--user", "is-active", "--", `${unit}.timer`]);
    const state = res.stdout.trim() || "inactive";
    return {
      platform: process.platform,
      backend: this.backend,
      label: `${unit}.timer`,
      loaded: res.ok && state === "active",
      state,
    };
  }
}
