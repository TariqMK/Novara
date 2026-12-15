// Talks to the desktop shell: app details, the log file, opening Novara's GitHub pages and showing the logs.

import { invoke } from "@tauri-apps/api/core";

export interface AppInfo {
  name: string;
  version: string;
  buildKind: string;
  os: string;
  mode: "normal" | "selfTest" | "e2e";
  dataDir: string;
  logPath: string | null;
  logOk: boolean;
  dataProblem: string | null;
  workDir: string | null;
  isMac: boolean;
}

export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

type Level = "info" | "warning" | "error";

/** Writes one line to Novara.log. Never throws. Never pass text the user typed or file contents. */
export function log(level: Level, area: string, message: string): void {
  invoke("log_line", { level, area, message }).catch(() => {});
}

export const logInfo = (area: string, message: string) => log("info", area, message);
export const logWarn = (area: string, message: string) => log("warning", area, message);
export const logError = (area: string, message: string) => log("error", area, message);

/** Sends every uncaught error in the window to the log, with its stack. */
export function hookErrors(): void {
  window.addEventListener("error", (e) => {
    logError("window", `Uncaught error: ${e.message} at ${e.filename}:${e.lineno}:${e.colno}\n${(e.error as Error | undefined)?.stack ?? ""}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason as Error | undefined;
    logError("window", `Unhandled promise rejection: ${r?.message ?? String(e.reason)}\n${r?.stack ?? ""}`);
  });
}

export function openGithub(url: string): Promise<void> {
  return invoke("open_github", { url });
}

/** Shows the log file in the file manager. Rejects with the log file's path if that fails. */
export function viewLogs(): Promise<void> {
  return invoke("view_logs");
}

export function thirdPartyLicenses(): Promise<string> {
  return invoke<string>("third_party_licenses");
}

export function readTextFile(path: string): Promise<string> {
  return invoke<string>("read_text_file", { path });
}

export function writeTextFile(path: string, contents: string): Promise<void> {
  return invoke("write_text_file", { path, contents });
}

/** Writes a file from base64 data, for images. */
export function writeBinaryFile(path: string, base64: string): Promise<void> {
  return invoke("write_binary_file", { path, base64 });
}

/** Tells the shell the page has loaded, with the free screen area, so it can size and show the window. */
export function windowReady(): Promise<void> {
  return invoke("window_ready", { screenW: screen.availWidth, screenH: screen.availHeight });
}

export function finishCheck(ok: boolean, lines: string[]): Promise<void> {
  return invoke("finish_check", { ok, lines });
}

/** What the platform calls its file manager, for button tooltips. */
export function fileManagerName(info: AppInfo): string {
  if (info.isMac) return "Finder";
  return navigator.userAgent.includes("Windows") ? "File Explorer" : "the file manager";
}
