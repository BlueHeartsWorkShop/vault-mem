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

export function validateScheduleLabel(label: string): string {
  if (!/^[A-Za-z0-9._-]+$/.test(label) || /[\r\n]/.test(label)) {
    throw new Error(`Invalid scheduler label: ${JSON.stringify(label)}`);
  }
  return label;
}
