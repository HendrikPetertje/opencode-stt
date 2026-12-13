import { modelById } from '../../shared/models.ts';
import { logError } from '../../utils/log.ts';
import { modelPath, runtimeReady } from '../engine/installed.ts';
import { downloadModel, installRuntime } from '../engine/runtime.ts';
import { touch } from '../repositories/store.ts';
import type { Dictation, InstallInput } from '../types.ts';
import { status } from './notify.ts';

/** Installs what a speech model needs, in order: its engine's environment, then the model files. */
export const install = async (d: Dictation, input: InstallInput) => {
  const model = modelById(String(input.id ?? ''));
  if (!model) return { ok: false, error: 'Unknown model.' };
  if (d.busy) return { ok: false, error: `Already installing ${d.busy}.` };
  d.busy = model.label;
  status(d);
  try {
    if (!runtimeReady(model.engine)) {
      const engine = await installRuntime(model.engine);
      if ('error' in engine) {
        logError(`install ${model.engine}`, engine.error);
        return { ok: false, error: `Install failed: ${engine.error}` };
      }
    }
    if (!modelPath(model, d.options.modelsDir)) {
      const downloaded = await downloadModel(model, d.options.modelsDir);
      if ('error' in downloaded) {
        logError(`download ${model.id}`, downloaded.error);
        return { ok: false, error: `Download failed: ${downloaded.error}` };
      }
    }
    d.overrides = { ...d.overrides, speechModel: model.id };
    touch(d);
    return { ok: true };
  } finally {
    d.busy = '';
    status(d);
  }
};
