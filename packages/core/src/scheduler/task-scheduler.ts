import { execFile } from "node:child_process";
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

export class TaskSchedulerAdapter implements SchedulerAdapter {
  readonly backend = "task-scheduler" as const;

  async install(options: ScheduleInstallOptions): Promise<{ ok: boolean; message: string }> {
    validateScheduleLabel(options.label);
    if ([options.command, ...options.args].some((value) => /[\r\n]/.test(value))) {
      throw new Error("Scheduler command and args must be single-line strings");
    }
    const minutes = Math.max(1, Math.round(options.intervalSeconds / 60));
    const tr = [options.command, ...options.args]
      .map((a) => `"${a.replace(/"/g, '\\"')}"`)
      .join(" ");
    const res = await run("schtasks", [
      "/Create",
      "/F",
      "/SC",
      "MINUTE",
      "/MO",
      String(minutes),
      "/TN",
      options.label,
      "/TR",
      tr,
    ]);
    return {
      ok: res.ok,
      message: res.ok
        ? `Installed Windows scheduled task ${options.label} (every ${minutes}m)`
        : `Failed to create scheduled task: ${res.stderr.trim()}`,
    };
  }

  async uninstall(label: string): Promise<{ ok: boolean; message: string }> {
    validateScheduleLabel(label);
    const res = await run("schtasks", ["/Delete", "/F", "/TN", label]);
    return {
      ok: res.ok,
      message: res.ok
        ? `Removed scheduled task ${label}`
        : `Failed to remove scheduled task: ${res.stderr.trim()}`,
    };
  }

  async status(label: string): Promise<SchedulerStatus> {
    validateScheduleLabel(label);
    const res = await run("schtasks", ["/Query", "/TN", label, "/FO", "LIST"]);
    if (!res.ok) {
      return {
        platform: process.platform,
        backend: this.backend,
        label,
        loaded: false,
        state: "unloaded",
      };
    }
    const match = /^Status:\s*(.+)$/m.exec(res.stdout);
    return {
      platform: process.platform,
      backend: this.backend,
      label,
      loaded: true,
      state: match ? match[1].trim() : "ready",
    };
  }
}
