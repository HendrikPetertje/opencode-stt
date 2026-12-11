import { homedir } from "node:os";
import { join, resolve } from "node:path";

export function expandHome(path: string): string {
  if (path === "~") return homedir();
  return resolve(path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);
}

/**
 * Logs live outside every watched directory: writing under the config dir or a
 * project makes OpenCode reload plugins in a loop.
 */
export function stateDir(): string {
  return join(process.env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "opencode-stt");
}

/** Python environments and downloaded models. Never under the config dir or a project, for the same reason as the logs. */
export function dataDir(): string {
  return join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode-stt");
}

/** Hugging Face's cache folder, where the MLX models live. */
export function huggingFaceHome(): string {
  return process.env.HF_HOME || join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "huggingface");
}
