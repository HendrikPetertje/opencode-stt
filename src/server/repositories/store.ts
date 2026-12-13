import { addTranscript, addUsage, type CallUsage, emptyCost, prune } from '../../shared/cost.ts';
import { newRecordingId, type Recording, withRecording } from '../../shared/recording.ts';
import { defaults, type Settings } from '../../shared/settings.ts';
import { json } from '../../utils/json.ts';
import { logError } from '../../utils/log.ts';
import type { Dictation } from '../types.ts';

const MAX_SESSIONS = 200;
const SAVE_DELAY_MS = 300;

/** The settings in force: the plugin options' defaults with what the user changed on top. */
export const settingsOf = (d: Dictation): Settings => ({ ...defaults(d.options), ...d.overrides });

/** Writes the settings, cost and recordings to the server's storage, a moment after the last change. */
const persist = (d: Dictation) => {
  clearTimeout(d.saveTimer);
  d.saveTimer = setTimeout(() => {
    for (const [key, value] of [
      ['settings', d.overrides],
      ['cost', d.costs],
      ['recordings', d.history],
    ] as const) {
      d.deps.storage.set(key, json(value)).catch((error: unknown) => logError(`dictation: saving ${key}`, error));
    }
  }, SAVE_DELAY_MS);
};

/** Something remembered changed: save it and tell the clients to read `state` again. */
export const touch = (d: Dictation) => {
  persist(d);
  d.deps.emit('changed', {});
};

export const addCost = (d: Dictation, sessionID: string, usage: 'none' | CallUsage | undefined) => {
  const total = d.costs[sessionID] ?? emptyCost();
  const next = usage === 'none' ? addTranscript(total) : addUsage(total, usage);
  delete d.costs[sessionID];
  d.costs[sessionID] = next;
  d.costs = prune(d.costs, MAX_SESSIONS);
};

export const addRecording = (d: Dictation, sessionID: string, recording: Omit<Recording, 'id'>): Recording => {
  const full: Recording = { ...recording, id: newRecordingId(recording.at, d.counter++) };
  const next = withRecording(d.history[sessionID] ?? [], full);
  delete d.history[sessionID];
  d.history[sessionID] = next;
  d.history = prune(d.history, MAX_SESSIONS);
  touch(d);
  return full;
};

/** A recording that failed, kept so the sidebar and the modal can say why. */
export const failed = (
  d: Dictation,
  sessionID: string,
  at: number,
  durationMs: number,
  label: string,
  detail: string,
) => addRecording(d, sessionID, { at, durationMs, ok: false, label, detail });
