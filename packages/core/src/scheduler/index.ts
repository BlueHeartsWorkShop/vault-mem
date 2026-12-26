import { LaunchdScheduler } from "./launchd.js";
import { SystemdScheduler } from "./systemd.js";
import { TaskSchedulerAdapter } from "./task-scheduler.js";
import type { SchedulerAdapter } from "./types.js";

export * from "./types.js";
export * from "./launchd.js";
export * from "./systemd.js";
export * from "./task-scheduler.js";

export function getScheduler(platform: NodeJS.Platform = process.platform): SchedulerAdapter {
  if (platform === "darwin") return new LaunchdScheduler();
  if (platform === "linux") return new SystemdScheduler();
  if (platform === "win32") return new TaskSchedulerAdapter();
  return {
    backend: "unsupported",
    async install() {
      return { ok: false, message: `Unsupported platform: ${platform}` };
    },
    async uninstall() {
      return { ok: false, message: `Unsupported platform: ${platform}` };
    },
    async status(label) {
      return {
        platform,
        backend: "unsupported",
        label,
        loaded: false,
        state: "unsupported",
      };
    },
  };
}
