import { emptyCost } from '../../shared/cost.ts';
import { REASON, withInserted, withoutRecording } from '../../shared/recording.ts';
import type { Settings } from '../../shared/settings.ts';
import { failed, touch } from '../repositories/store.ts';
import type { AdoptInput, Dictation, FailInput, RecordingInput, SettingInput } from '../types.ts';
import { HOME_KEY } from './review.ts';

const KEYS = new Set<keyof Settings>([
  'speechModel',
  'language',
  'chunkMs',
  'mic',
  'review',
  'reviewWindow',
  'enterSends',
  'model',
]);

export const setSetting = (d: Dictation, input: SettingInput) => {
  const key = input.key as keyof Settings;
  if (!KEYS.has(key)) return { ok: false, error: 'Unknown setting.' };
  d.overrides = { ...d.overrides, [key]: input.value };
  touch(d);
  return { ok: true };
};

export const resetSettings = (d: Dictation) => {
  d.overrides = {};
  touch(d);
  return { ok: true };
};

export const removeRecording = (d: Dictation, input: RecordingInput) => {
  const sessionID = input.sessionID || HOME_KEY;
  const list = d.history[sessionID];
  if (list) d.history[sessionID] = withoutRecording(list, String(input.id));
  touch(d);
  return { ok: true };
};

export const markInserted = (d: Dictation, input: RecordingInput) => {
  const sessionID = input.sessionID || HOME_KEY;
  const list = d.history[sessionID];
  if (list) d.history[sessionID] = withInserted(list, String(input.id));
  touch(d);
  return { ok: true };
};

/** A failure the client found before or while capturing (no sox, the microphone died). */
export const fail = (d: Dictation, input: FailInput) => {
  failed(
    d,
    input.sessionID || HOME_KEY,
    input.at ?? Date.now(),
    input.durationMs ?? 0,
    String(input.label ?? REASON.error),
    String(input.detail ?? ''),
  );
  return { ok: true };
};

/** Moves what was recorded on the home screen to the chat that was started from it. */
export const adopt = (d: Dictation, input: AdoptInput) => {
  const from = input.from || HOME_KEY;
  const to = input.to;
  if (!to || to === from) return { ok: false };
  const moved = d.history[from] ?? [];
  const cost = d.costs[from];
  delete d.history[from];
  delete d.costs[from];
  const own = d.history[to] ?? [];
  delete d.history[to];
  d.history[to] = [...own, ...moved];
  if (cost) {
    const base = d.costs[to] ?? emptyCost();
    delete d.costs[to];
    d.costs[to] = {
      usd: base.usd + cost.usd,
      transcripts: base.transcripts + cost.transcripts,
      calls: base.calls + cost.calls,
      unpriced: base.unpriced + cost.unpriced,
      input: base.input + cost.input,
      output: base.output + cost.output,
      cacheRead: base.cacheRead + cost.cacheRead,
      cacheWrite: base.cacheWrite + cost.cacheWrite,
    };
  }
  touch(d);
  return { ok: true };
};
