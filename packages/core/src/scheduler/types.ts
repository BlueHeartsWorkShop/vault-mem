export interface ScheduleInstallOptions {
  label: string;
  intervalSeconds: number;
  command: string;
  args: string[];
  logPath?: string;
}

export interface SchedulerStatus {
  platform: string;
  backend: "launchd" | "systemd" | "task-scheduler" | "unsupported";
  label: string;
  loaded: boolean;
  state: string;
  runs?: number;
  lastExitCode?: number | null;
}

export interface SchedulerAdapter {
  readonly backend: SchedulerStatus["backend"];
  install(options: ScheduleInstallOptions): Promise<{ ok: boolean; message: string }>;
  uninstall(label: string): Promise<{ ok: boolean; message: string }>;
  status(label: string): Promise<SchedulerStatus>;
}
