import { archiveFolder, type SttModel } from "./models.ts";

/** What the sidecar writes on stdout, one JSON object per line. */
export type SidecarMessage =
  | { type: "ready" }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "error"; message: string };

/** One stdout line as a message; anything else (a library's stray print) is ignored. */
export function parseLine(line: string): SidecarMessage | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const value = JSON.parse(trimmed);
    switch (value?.type) {
      case "ready":
        return { type: "ready" };
      case "partial":
      case "final":
        return typeof value.text === "string" ? { type: value.type, text: value.text } : undefined;
      case "error":
        return { type: "error", message: String(value.message ?? "unknown error") };
    }
  } catch {}
  return undefined;
}

export interface SidecarSettings {
  /** The model folder: for MLX the Hugging Face snapshot, for sherpa the unpacked archive. */
  path: string;
  chunkMs: number;
  /** A locale or `auto`; only sent for multilingual models. */
  language: string;
}

/** Command line arguments of `stt_sidecar.py` (after the script path). */
export function sidecarArgs(model: SttModel, settings: SidecarSettings): string[] {
  if (model.engine === "sherpa") return ["--engine", "sherpa", "--model-dir", settings.path];
  const args = ["--engine", "mlx", "--model", settings.path, "--chunk-ms", String(settings.chunkMs)];
  if (model.multilingual && settings.language) args.push("--language", settings.language);
  return args;
}

/** The folder a sherpa model is unpacked into, inside the models folder. */
export const sherpaFolder = (model: SttModel): string => archiveFolder(model.url ?? "");
