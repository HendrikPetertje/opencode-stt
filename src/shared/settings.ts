import { defaultModelId } from './models.ts';
import type { Options } from './options.ts';

/** Remembered across projects and sessions (TUI durable storage). */
export interface Settings {
  /** Speech model id, see models.ts; empty follows the platform default. */
  speechModel: string;
  /** Locale for the multilingual models, or `auto`. */
  language: string;
  /** MLX look-ahead in ms. */
  chunkMs: number;
  /** Input device name; empty is the system default. */
  mic: string;
  review: boolean;
  /** Sentences the reviewer may rewrite per call; 0 is all. */
  reviewWindow: number;
  /** While recording, Enter stops and sends. */
  enterSends: boolean;
  /** Reviewer as `provider/model`; empty until picked or set through the `model` option. */
  model: string;
  /** TUI only (the desktop window has its own): a mic icon at the left of the footer while not recording. */
  footerIcon: boolean;
}

export function defaults(options: Options): Settings {
  return {
    speechModel: options.speechModel ?? '',
    language: options.language,
    chunkMs: options.chunkMs,
    mic: '',
    review: options.review,
    reviewWindow: options.reviewWindow,
    enterSends: options.enterSends,
    model: options.model ?? '',
    footerIcon: true,
  };
}

/** The speech model id in use: the setting, or the default for this machine. */
export const speechModelId = (settings: Settings, platform: string, arch: string): string =>
  settings.speechModel || defaultModelId(platform, arch);

export type RowKey =
  | 'speechModel'
  | 'language'
  | 'chunkMs'
  | 'mic'
  | 'review'
  | 'reviewWindow'
  | 'model'
  | 'enterSends'
  | 'footerIcon'
  | 'reset';

export interface Row {
  key: RowKey;
  label: string;
  icon: 'speech' | 'language' | 'chunk' | 'mic' | 'review' | 'window' | 'model' | 'enter' | 'reset';
  description: string;
}

export const ROWS: readonly Row[] = [
  {
    key: 'speechModel',
    label: 'Speech model',
    icon: 'speech',
    description:
      "space: pick the speech model. Models (and the engine they run on) that aren't installed yet can be installed from the picker.",
  },
  {
    key: 'language',
    label: 'Language',
    icon: 'language',
    description:
      'space: pick the spoken language. Only the multilingual models use it; the English ones always use English.',
  },
  {
    key: 'chunkMs',
    label: 'Chunk size',
    icon: 'chunk',
    description:
      'space: pick how much audio the MLX models wait for before showing text. Smaller shows text sooner, larger is a bit more accurate. The sherpa models have it built in.',
  },
  { key: 'mic', label: 'Microphone', icon: 'mic', description: 'space: pick the input device.' },
  {
    key: 'review',
    label: 'Review with LLM',
    icon: 'review',
    description:
      "Have the reviewer model fix mis-heard words, software terms and punctuation as you dictate, and once more when you stop. Off: you get the speech model's text as is.",
  },
  {
    key: 'reviewWindow',
    label: 'Review window',
    icon: 'window',
    description:
      'space: pick how many of the latest sentences the reviewer sees and may rewrite per call. All sends the whole transcript every time; fewer is cheaper and leaves older text alone.',
  },
  {
    key: 'model',
    label: 'Reviewer model',
    icon: 'model',
    description:
      'space: pick the model that reviews transcripts. Same provider as your chat model: priced. Other provider: works, but unpriced.',
  },
  {
    key: 'enterSends',
    label: 'Enter sends',
    icon: 'enter',
    description:
      'While recording, Enter stops the recording and sends the message, like the submit key. Only while recording: Enter does nothing special otherwise.',
  },
  {
    key: 'footerIcon',
    label: 'Footer mic icon',
    icon: 'mic',
    description:
      'Show a small mic icon at the left of the footer while not recording; click it to start. While recording the level meter always shows. Only for this terminal UI: the desktop app has its own setting.',
  },
  {
    key: 'reset',
    label: 'Reset to defaults',
    icon: 'reset',
    description:
      'Forget every change made here and go back to the plugin options in opencode.jsonc (or the built-in defaults). space: reset.',
  },
];

/** Rows that run an action instead of changing a value. */
export const ACTIONS: ReadonlySet<RowKey> = new Set(['reset']);

/** Rows that open a picker instead of toggling. */
export const PICKERS: ReadonlySet<RowKey> = new Set([
  'speechModel',
  'language',
  'chunkMs',
  'mic',
  'reviewWindow',
  'model',
]);

/** Applies a space/h/l press to a toggle row. */
export function toggle(settings: Settings, key: RowKey, input: 'toggle' | 'left' | 'right'): Settings {
  if (key !== 'review' && key !== 'enterSends' && key !== 'footerIcon') return settings;
  return { ...settings, [key]: input === 'toggle' ? !settings[key] : input === 'right' };
}

/** The settings whose value differs from `base` (the plugin options, or the built-in defaults). */
export function changed(current: Settings, base: Settings): (keyof Settings)[] {
  return (Object.keys(base) as (keyof Settings)[]).filter((key) => current[key] !== base[key]);
}

/** "All" or the number of sentences, for the picker and the row. */
export const windowLabel = (window: number): string =>
  window === 0 ? 'all sentences' : window === 1 ? 'last sentence' : `last ${window} sentences`;
