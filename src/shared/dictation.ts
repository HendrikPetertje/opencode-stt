import type { CostTotal } from './cost.ts';
import type { Recording } from './recording.ts';
import type { Settings } from './settings.ts';
import { field, isRecord } from './values.ts';

export type Phase = 'idle' | 'recording' | 'transcribing' | 'reviewing';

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
  /** How the machine records (sox's driver): the window starts sox with it. */
  backend: 'coreaudio' | 'pulseaudio' | 'default';
  speechModel: string;
  defaultSpeechModel: string;
  models: ModelInfo[];
  recordings: Recording[];
  cost: CostTotal;
}

export const isServerState = (value: unknown): value is ServerState =>
  isRecord(value) && typeof value.phase === 'string' && isRecord(value.settings);

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** What the server's `start` method answers: a take ID, or why there is none. */
export interface StartReply {
  ok: boolean;
  takeId?: string;
  error?: string;
  busy: boolean;
}

export const startReply = (reply: unknown): StartReply => ({
  ok: field(reply, 'ok') === true,
  takeId: text(field(reply, 'takeId')),
  error: text(field(reply, 'error')),
  busy: field(reply, 'busy') === true,
});

/** What `finish` answers: the text, and the recording the server filed (or the failure it filed). */
export interface FinishReply {
  ok: boolean;
  text: string;
  recording?: Recording;
}

export const finishReply = (reply: unknown): FinishReply => {
  const recording = field(reply, 'recording');
  return {
    ok: field(reply, 'ok') === true,
    text: text(field(reply, 'text')) ?? '',
    recording: isRecord(recording) ? (recording as unknown as Recording) : undefined,
  };
};

/** What `install` answers. */
export const installReply = (reply: unknown): { ok: boolean; error?: string } => ({
  ok: field(reply, 'ok') === true,
  error: text(field(reply, 'error')),
});

/** The `text` event: what the prompt should show while recording, or that the take ended. */
export interface TextEvent {
  takeId?: string;
  text: string;
  failed: boolean;
  aborted: boolean;
}

export const textEvent = (data: unknown): TextEvent => ({
  takeId: text(field(data, 'takeId')),
  text: String(field(data, 'text') ?? ''),
  failed: !!field(data, 'failed'),
  aborted: !!field(data, 'aborted'),
});

/** The `status` event. */
export interface StatusEvent {
  phase: Phase;
  ready: boolean;
  busy: string;
  takeId: string | null;
  sessionID: string | null;
}

export const statusEvent = (data: unknown): StatusEvent => {
  const phase = field(data, 'phase');
  return {
    phase: phase === 'recording' || phase === 'transcribing' || phase === 'reviewing' ? phase : 'idle',
    ready: !!field(data, 'ready'),
    busy: String(field(data, 'busy') ?? ''),
    takeId: text(field(data, 'takeId')) ?? null,
    sessionID: text(field(data, 'sessionID')) ?? null,
  };
};

/** Whether an RPC call failed only because the server has not registered its methods yet. */
export const isRpcUnavailable = (error: unknown): boolean => field(error, 'type') === 'rpc.unavailable';
