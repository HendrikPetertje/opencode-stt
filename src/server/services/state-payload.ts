import { emptyCost } from '../../shared/cost.ts';
import type { ModelInfo, ServerState } from '../../shared/dictation.ts';
import { defaultModelId, engineSupported, MODELS, RUNTIMES } from '../../shared/models.ts';
import { changed, defaults, speechModelId } from '../../shared/settings.ts';
import { detectBackend } from '../../utils/devices.ts';
import { json } from '../../utils/json.ts';
import { modelPath, modelsFolder, runtimeReady } from '../engine/installed.ts';
import { settingsOf } from '../repositories/store.ts';
import type { Dictation, StartInput } from '../types.ts';
import { HOME_KEY } from './review.ts';

let detected: ReturnType<typeof detectBackend> | undefined;
const backend = () => (detected ??= detectBackend());

const modelList = (d: Dictation): ModelInfo[] =>
  MODELS.map((model) => ({
    id: model.id,
    label: model.label,
    size: model.size,
    engine: model.engine,
    group: RUNTIMES[model.engine].group,
    multilingual: model.multilingual,
    supported: engineSupported(model.engine, process.platform, process.arch),
    installed: runtimeReady(model.engine) && modelPath(model, d.options.modelsDir) !== undefined,
    blurb: RUNTIMES[model.engine].blurb,
    folder: model.engine === 'mlx' ? 'the Hugging Face cache' : modelsFolder(d.options.modelsDir),
    runtimeInstalled: runtimeReady(model.engine),
  }));

/** Everything a client shows for one session: the phase, the settings, the models, the recordings and the cost. */
export const state = async (d: Dictation, input: StartInput): Promise<ServerState> => {
  await d.loaded;
  const sessionID = input.sessionID || HOME_KEY;
  const current = settingsOf(d);
  return json({
    phase: d.phase,
    ready: d.ready,
    busy: d.busy,
    takeId: d.take?.id ?? null,
    takeSessionID: d.take?.sessionID ?? null,
    backend: backend(),
    settings: current,
    changed: changed(current, defaults(d.options)),
    options: {
      keybind: d.options.keybind,
      recordKeybind: d.options.recordKeybind,
      submitKeybind: d.options.submitKeybind,
      modelsDir: d.options.modelsDir ?? null,
    },
    speechModel: speechModelId(current, process.platform, process.arch),
    defaultSpeechModel: defaultModelId(process.platform, process.arch),
    models: modelList(d),
    recordings: d.history[sessionID] ?? [],
    cost: d.costs[sessionID] ?? emptyCost(),
  });
};
