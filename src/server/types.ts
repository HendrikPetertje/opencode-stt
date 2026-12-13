import type { Plugin } from '@opencode/plugin';
import type { CostTotal } from '../shared/cost.ts';
import type { Phase } from '../shared/dictation.ts';
import type { Options } from '../shared/options.ts';
import type { NormalizeInput, NormalizeReply } from '../shared/protocol.ts';
import type { Recording } from '../shared/recording.ts';
import type { Settings } from '../shared/settings.ts';
import type { Live } from './engine/live.ts';

export type Ctx = Plugin.Context;
export type { Phase };

export type EventName = 'status' | 'text' | 'changed';

/** What dictation needs from the outside: the review call, the storage, and a way to tell the clients. */
export interface Deps {
  options: Options;
  normalize(input: NormalizeInput): Promise<NormalizeReply>;
  storage: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> };
  emit(event: EventName, data: Record<string, unknown>): void;
  titleOf?(sessionID: string): Promise<string | undefined>;
}

/** The recording in progress, server side. */
export interface Take {
  id: string;
  sessionID: string;
  at: number;
  live: Live;
  bytes: number;
  /** When the client last sent audio: it is also the sign that the client is still there. */
  lastAudio: number;
  heard: string;
  taken: number;
  committed: string;
  tail: string;
  reviewing: boolean;
  stale: boolean;
  reviewFailed: boolean;
  cancelled: boolean;
}

/** The one dictation of the server: what is remembered and the take in progress. Services work on it. */
export interface Dictation {
  deps: Deps;
  options: Options;
  overrides: Partial<Settings>;
  costs: Record<string, CostTotal>;
  history: Record<string, Recording[]>;
  phase: Phase;
  ready: boolean;
  /** Label of the model being installed; empty when nothing is. */
  busy: string;
  take?: Take;
  counter: number;
  takeCounter: number;
  /** Resolves when the stored state has been read. */
  loaded: Promise<void>;
  saveTimer?: ReturnType<typeof setTimeout>;
}

/** What the newest live copy of the plugin offers: the server runs one copy per location and one per hot reload. */
export interface Latest {
  emit: Deps['emit'];
  storage: Deps['storage'];
  normalize: Deps['normalize'];
}

/** State on `globalThis`: an RPC call can land in any copy, so the one dictation lives here. */
export interface Shared {
  dictation?: Dictation;
  latest?: Latest;
}

export interface StartInput {
  sessionID?: string;
}
export interface AudioInput {
  takeId?: string;
  pcm?: string;
}
export interface TakeInput {
  takeId?: string;
}
export interface InstallInput {
  id?: string;
}
export interface SettingInput {
  key?: string;
  value?: unknown;
}
export interface RecordingInput {
  sessionID?: string;
  id?: string;
}
export interface FailInput {
  sessionID?: string;
  at?: number;
  durationMs?: number;
  label?: string;
  detail?: string;
}
export interface AdoptInput {
  from?: string;
  to?: string;
}
