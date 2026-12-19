import { BYTES_PER_SECOND } from '../../shared/audio.ts';
import { engineSupported, modelById, RUNTIMES, type SttModel } from '../../shared/models.ts';
import { REASON } from '../../shared/recording.ts';
import { joinText, takeCompleted } from '../../shared/review.ts';
import { speechModelId } from '../../shared/settings.ts';
import { sidecarArgs } from '../../shared/sidecar.ts';
import { logError } from '../../utils/log.ts';
import { modelPath, runtimeReady } from '../engine/installed.ts';
import { Live } from '../engine/live.ts';
import { addCost, addRecording, failed, settingsOf } from '../repositories/store.ts';
import type { AudioInput, Dictation, StartInput, Take, TakeInput } from '../types.ts';
import { setPhase, show, status } from './notify.ts';
import { HOME_KEY, hear, idle, reviewEnabled, reviewOnce } from './review.ts';

/** A recording whose client sent no audio for this long is abandoned (the window closed or crashed). Audio flows ten times a second. */
const SILENCE_LIMIT_MS = 6000;
const WATCHDOG_MS = 1000;
const SETTINGS_HINT = 'Open the voice settings to pick one.';

export const modelInUse = (d: Dictation): SttModel | undefined =>
  modelById(speechModelId(settingsOf(d), process.platform, process.arch));

export const start = async (d: Dictation, input: StartInput) => {
  await d.loaded;
  const sessionID = input.sessionID || HOME_KEY;
  const now = Date.now();
  if (d.take || d.phase !== 'idle')
    return { ok: false, busy: true, error: 'Another window is already recording. Stop that recording first.' };

  const model = modelInUse(d);
  const fail = (label: string, detail: string) => {
    failed(d, sessionID, now, 0, label, detail);
    return { ok: false, error: detail, label };
  };
  if (!model) return fail(REASON.noModel, `Unknown speech model ${settingsOf(d).speechModel}. ${SETTINGS_HINT}`);
  if (!engineSupported(model.engine, process.platform, process.arch))
    return fail(REASON.noEngine, `${RUNTIMES[model.engine].label} does not run on this machine. ${SETTINGS_HINT}`);
  if (!runtimeReady(model.engine))
    return fail(
      REASON.noEngine,
      `${RUNTIMES[model.engine].label} is not installed. Pick the speech model in the voice settings to install it.`,
    );
  const path = modelPath(model, d.options.modelsDir);
  if (!path)
    return fail(REASON.noModel, `${model.label} is not downloaded. Pick it in the voice settings to download it.`);

  const { chunkMs, language } = settingsOf(d);
  const current: Take = {
    id: `take-${Date.now().toString(36)}-${d.takeCounter++}`,
    sessionID,
    at: now,
    live: new Live({
      engine: model.engine,
      args: sidecarArgs(model, { path, chunkMs, language }),
      onReady: () => {
        d.ready = true;
        status(d);
      },
      onPartial: (text) => hear(d, current, text),
      onFailure: (message) => {
        logError('speech engine', message);
        if (d.take !== current || d.phase !== 'recording') return;
        d.take = undefined;
        current.cancelled = true;
        failed(d, sessionID, now, Date.now() - now, REASON.engine, message);
        setPhase(d, 'idle');
        d.deps.emit('text', { takeId: current.id, sessionID, text: '', failed: true });
      },
    }),
    bytes: 0,
    lastAudio: Date.now(),
    heard: '',
    taken: 0,
    committed: '',
    tail: '',
    reviewing: false,
    stale: false,
    reviewFailed: false,
    cancelled: false,
  };
  d.take = current;
  d.ready = false;
  current.live.start();
  setPhase(d, 'recording');
  return { ok: true, takeId: current.id };
};

/** One block of 16 kHz mono 16-bit little-endian samples, base64. */
export const audio = (d: Dictation, input: AudioInput) => {
  const current = d.take;
  if (!current || current.id !== input.takeId || d.phase !== 'recording' || typeof input.pcm !== 'string')
    return { ok: false };
  const bytes = Buffer.from(input.pcm, 'base64');
  current.bytes += bytes.length;
  current.lastAudio = Date.now();
  // An empty block is a heartbeat: the desktop window sends one now and then while its recorder is silent.
  if (bytes.length > 0) current.live.write(bytes);
  return { ok: true };
};

export const finish = async (d: Dictation, input: TakeInput) => {
  const current = d.take;
  if (!current || current.id !== input.takeId) return { ok: false, error: 'No such recording.' };
  const { sessionID, at } = current;
  setPhase(d, 'transcribing');
  try {
    const durationMs = Math.round((current.bytes / BYTES_PER_SECOND) * 1000) || Date.now() - at;
    if (current.bytes === 0) {
      current.live.kill();
      const recording = failed(
        d,
        sessionID,
        at,
        durationMs,
        REASON.noAudio,
        'No audio reached the speech engine: the microphone may not be allowed.',
      );
      return { ok: false, recording, text: '' };
    }
    const ended = await current.live.finish();
    if ('error' in ended) logError('speech engine (finish)', ended.error);
    const heard = ('text' in ended ? ended.text : current.heard).trim();
    if (!heard) {
      const recording =
        'error' in ended
          ? failed(d, sessionID, at, durationMs, REASON.engine, ended.error)
          : failed(
              d,
              sessionID,
              at,
              durationMs,
              REASON.noSpeech,
              'The speech engine heard no speech in the recording.',
            );
      return { ok: false, recording, text: '' };
    }
    const found = takeCompleted(heard);
    const fresh = found.done.slice(current.taken);
    current.committed = joinText(joinText(current.committed, fresh.join(' ')), found.tail);
    current.tail = '';
    current.heard = heard;
    show(d, current);

    if (reviewEnabled(d)) {
      setPhase(d, 'reviewing');
      await idle(current);
      await reviewOnce(d, current);
    }
    const text = current.committed;
    addCost(d, sessionID, 'none');
    const recording = addRecording(d, sessionID, {
      at,
      durationMs,
      ok: true,
      label: current.reviewFailed ? 'raw text' : 'success',
      text,
      raw: text === heard ? undefined : heard,
    });
    return { ok: true, recording, text };
  } catch (error) {
    logError('dictation finish', error);
    const recording = failed(d, sessionID, at, Date.now() - at, REASON.error, (error as Error).message);
    return { ok: false, recording, text: '' };
  } finally {
    current.cancelled = true;
    current.live.kill();
    if (d.take === current) d.take = undefined;
    setPhase(d, 'idle');
  }
};

export const cancel = (d: Dictation, input: TakeInput) => {
  const current = d.take;
  if (!current || (input.takeId && current.id !== input.takeId) || d.phase !== 'recording') return { ok: false };
  d.take = undefined;
  current.cancelled = true;
  current.live.kill();
  setPhase(d, 'idle');
  return { ok: true };
};

/** The client that was recording is gone: free the engine so another window can record. */
export function startWatchdog(d: Dictation): void {
  const watchdog = setInterval(() => {
    const current = d.take;
    if (!current || d.phase !== 'recording' || Date.now() - current.lastAudio < SILENCE_LIMIT_MS) return;
    logError('dictation', `no audio for ${SILENCE_LIMIT_MS} ms: the recording client is gone, ending the take`);
    d.take = undefined;
    current.cancelled = true;
    current.live.kill();
    failed(
      d,
      current.sessionID,
      current.at,
      Date.now() - current.at,
      REASON.interrupted,
      'The window that was recording went away or stopped sending audio, so the recording was stopped.',
    );
    setPhase(d, 'idle');
    d.deps.emit('text', { takeId: current.id, sessionID: current.sessionID, text: '', aborted: true });
  }, WATCHDOG_MS);
  watchdog.unref?.();
}
