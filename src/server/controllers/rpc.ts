import { Stt } from '../../rpc.ts';
import type { NormalizeInput } from '../../shared/protocol.ts';
import { configFile } from '../../utils/config-file.ts';
import { json } from '../../utils/json.ts';
import type { Server } from '../context.ts';
import { createDictation } from '../repositories/dictation-state.ts';
import { install } from '../services/install.ts';
import { audio, cancel, finish, start, startWatchdog } from '../services/recording.ts';
import { adopt, fail, markInserted, removeRecording, resetSettings, setSetting } from '../services/settings.ts';
import { state } from '../services/state-payload.ts';
import type {
  AdoptInput,
  AudioInput,
  Dictation,
  FailInput,
  InstallInput,
  RecordingInput,
  SettingInput,
  StartInput,
  TakeInput,
} from '../types.ts';

/** The RPC schemas are loose objects (src/rpc.ts): a handler reads its input as the shape its client sends. */
const read = <T>(input: unknown): T => (input ?? {}) as T;

const NOT_STARTED = { error: 'The normalizer could not start; see the log' };

/** Registers the RPC the TUI and the desktop window talk to. */
export async function registerRpc(s: Server) {
  const { shared, reviewer } = s;
  const normalize = (input: NormalizeInput) => reviewer?.normalize(input) ?? Promise.resolve(NOT_STARTED);

  // The server runs one copy of the plugin per location and a new one on every hot reload, and an RPC call can land in
  // any of them: the one dictation (take, engine, stored state) lives on globalThis and reaches the newest copy's
  // emit, storage and normalizer through `latest`.
  const dictation = (): Dictation => {
    if (!shared.dictation) {
      shared.dictation = createDictation({
        options: s.options,
        normalize: (input) => latest().normalize(input),
        storage: {
          get: (key) => latest().storage.get(`dictation:${key}`),
          set: (key, value) => latest().storage.set(`dictation:${key}`, value),
        },
        emit: (event, data) => shared.latest?.emit(event, data),
      });
      startWatchdog(shared.dictation);
    }
    return shared.dictation;
  };
  const latest = () => {
    if (!shared.latest) throw new Error('the plugin has no live copy');
    return shared.latest;
  };

  const registration = await s.ctx.rpc.register(Stt, {
    config: async () => ({ ...s.options }),
    normalize: async (input) => normalize(read<NormalizeInput>(input)),
    state: async (input) => json(await state(dictation(), read<StartInput>(input))),
    start: async (input) => json(await start(dictation(), read<StartInput>(input))),
    audio: async (input) => json(await audio(dictation(), read<AudioInput>(input))),
    finish: async (input) => json(await finish(dictation(), read<TakeInput>(input))),
    cancel: async (input) => json(await cancel(dictation(), read<TakeInput>(input))),
    install: async (input) => json(await install(dictation(), read<InstallInput>(input))),
    setSetting: async (input) => json(await setSetting(dictation(), read<SettingInput>(input))),
    resetSettings: async () => json(await resetSettings(dictation())),
    removeRecording: async (input) => json(await removeRecording(dictation(), read<RecordingInput>(input))),
    markInserted: async (input) => json(await markInserted(dictation(), read<RecordingInput>(input))),
    fail: async (input) => json(await fail(dictation(), read<FailInput>(input))),
    adopt: async (input) => json(await adopt(dictation(), read<AdoptInput>(input))),
    configFile: async () => json({ path: configFile() }),
  });
  shared.latest = {
    emit: (event, data) => void registration.events.emit(event, json(data)).catch(() => {}),
    storage: s.ctx.storage,
    normalize,
  };

  return registration;
}
