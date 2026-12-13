import { DEFAULT_LANGUAGE } from './languages.ts';
import { defaultModelId } from './models.ts';

/** Sentences the review model may rewrite per call; 0 is the whole transcript. */
export const REVIEW_WINDOWS: readonly number[] = [1, 2, 3, 4, 0];

export interface Options {
  /** Reviewer model, `provider/model`; the modal's picker overrides it. */
  model?: string;
  /** Default speech model id (see models.ts); empty follows the platform. */
  speechModel?: string;
  /** Locale for the multilingual models, or `auto`. */
  language: string;
  /** MLX look-ahead in ms; the sherpa models have it built in. */
  chunkMs: number;
  /** Folder for the sherpa models and the Python environments. */
  modelsDir?: string;
  /** Have the reviewer model fix mis-heard words. On by default once a reviewer model is set. */
  review: boolean;
  /** How many sentences the reviewer sees and may rewrite per call; 0 is all. */
  reviewWindow: number;
  /** While recording, Enter stops and sends (like the submit key). Only while recording: Enter is untouched otherwise. */
  enterSends: boolean;
  /** Path to a replacement review system prompt. */
  prompt?: string;
  keybind: string;
  recordKeybind: string;
  submitKeybind: string;
}

const text = (value: unknown, fallback: string) =>
  typeof value === 'string' && value.trim() ? value.trim() : fallback;

export function parseOptions(raw: Record<string, unknown> | undefined): Options {
  const options = raw ?? {};
  const model = typeof options.model === 'string' && parseModel(options.model) ? options.model.trim() : undefined;
  return {
    model,
    speechModel:
      typeof options.speechModel === 'string' && options.speechModel.trim() ? options.speechModel.trim() : undefined,
    language: text(options.language, DEFAULT_LANGUAGE),
    chunkMs: typeof options.chunkMs === 'number' && options.chunkMs > 0 ? Math.round(options.chunkMs) : 560,
    modelsDir: typeof options.modelsDir === 'string' && options.modelsDir.trim() ? options.modelsDir.trim() : undefined,
    review: typeof options.review === 'boolean' ? options.review : model !== undefined,
    enterSends: options.enterSends !== false,
    reviewWindow:
      typeof options.reviewWindow === 'number' && REVIEW_WINDOWS.includes(options.reviewWindow)
        ? options.reviewWindow
        : 2,
    prompt: typeof options.prompt === 'string' && options.prompt.trim() ? options.prompt.trim() : undefined,
    keybind: text(options.keybind, '<leader>v'),
    recordKeybind: text(options.recordKeybind, 'ctrl+r'),
    submitKeybind: text(options.submitKeybind, '<leader>r'),
  };
}

/** The speech model an option set resolves to on this machine. */
export const speechModelOf = (options: Options, platform: string, arch: string): string =>
  options.speechModel ?? defaultModelId(platform, arch);

/** `"github-copilot/claude-haiku-5.5"` -> provider `github-copilot`, model `claude-haiku-5.5`. Model IDs may contain `/`. */
export function parseModel(value: unknown): { providerID: string; id: string } | undefined {
  if (typeof value !== 'string') return undefined;
  const slash = value.indexOf('/');
  if (slash <= 0 || slash === value.length - 1) return undefined;
  return { providerID: value.slice(0, slash).trim(), id: value.slice(slash + 1).trim() };
}
