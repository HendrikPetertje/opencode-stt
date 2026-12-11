import type { CostTotal } from "./cost.ts";
import type { Recording } from "./recording.ts";
import type { Settings } from "./settings.ts";

export type Phase = "idle" | "recording" | "transcribing" | "reviewing";

/** A speech model as the server reports it: what it is and whether it can be used on the server's machine now. */
export interface ModelInfo {
  id: string;
  label: string;
  size: string;
  engine: string;
  group: string;
  multilingual: boolean;
  supported: boolean;
  installed: boolean;
  blurb: string;
  folder: string;
  runtimeInstalled: boolean;
}

/** What the server's `state` method returns for one session. */
export interface ServerState {
  phase: Phase;
  ready: boolean;
  busy: string;
  takeId: string | null;
  takeSessionID: string | null;
  settings: Settings;
  /** Keys of `settings` that differ from the plugin options. */
  changed: string[];
  options: { keybind: string; recordKeybind: string; submitKeybind: string; modelsDir: string | null };
  speechModel: string;
  defaultSpeechModel: string;
  models: ModelInfo[];
  recordings: Recording[];
  cost: CostTotal;
}
