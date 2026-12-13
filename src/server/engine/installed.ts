/** Where the engines and models are, found by looking at the disk. No processes: the settings view may import this. */
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Engine, repoCacheName, type SttModel } from '../../shared/models.ts';
import { sherpaFolder } from '../../shared/sidecar.ts';
import { dataDir, expandHome, huggingFaceHome } from '../../utils/paths.ts';

export const sidecarScript = fileURLToPath(new URL('../../../sidecar/stt_sidecar.py', import.meta.url));

export const READY_MARK = '.stt-ready';

export const venvDir = (engine: Engine): string => join(dataDir(), `venv-${engine}`);
export const pythonPath = (engine: Engine): string => join(venvDir(engine), 'bin', 'python');
export const runtimeReady = (engine: Engine): boolean =>
  existsSync(join(venvDir(engine), READY_MARK)) && existsSync(pythonPath(engine));

/** Folder with the sherpa models; the plugin option `modelsDir` overrides it. */
export const modelsFolder = (custom?: string): string => (custom ? expandHome(custom) : join(dataDir(), 'models'));

/** Where an installed model is, or undefined. MLX models live in the Hugging Face cache, sherpa ones in the models folder. */
export function modelPath(model: SttModel, custom?: string): string | undefined {
  try {
    if (model.engine === 'sherpa') {
      const dir = join(modelsFolder(custom), sherpaFolder(model));
      return existsSync(join(dir, 'encoder.int8.onnx')) ? dir : undefined;
    }
    const snapshots = join(huggingFaceHome(), 'hub', repoCacheName(model.repo ?? ''), 'snapshots');
    for (const name of readdirSync(snapshots)) {
      const dir = join(snapshots, name);
      if (existsSync(join(dir, 'model.safetensors')) && existsSync(join(dir, 'config.json'))) return dir;
    }
  } catch {}
  return undefined;
}
