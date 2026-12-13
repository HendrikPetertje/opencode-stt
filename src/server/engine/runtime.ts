/**
 * The speech engines: one Python environment per engine (made with uv, or python's venv when uv is missing), and the
 * model files. Everything is installed on the user's request, never on its own. The sidecar script that runs inside
 * the environment is `sidecar/stt_sidecar.py`.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Engine, RUNTIMES, type SttModel } from '../../shared/models.ts';
import { sherpaFolder } from '../../shared/sidecar.ts';
import { onPath } from '../../utils/devices.ts';
import { dataDir } from '../../utils/paths.ts';
import { modelsFolder, pythonPath, READY_MARK, runtimeReady, venvDir } from './installed.ts';

const INSTALL_TIMEOUT_MS = 15 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 60 * 60_000;
/** Python versions tried when uv is not installed; mlx-audio needs 3.11. */
const PYTHONS = ['python3.13', 'python3.12', 'python3.11', 'python3'];

export type Outcome = { ok: true } | { error: string };

interface RunResult {
  code: number | null;
  output: string;
}

function run(command: string, args: string[], timeoutMs: number, env?: Record<string, string>): Promise<RunResult> {
  return new Promise((resolve) => {
    let output = '';
    const proc = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve({ code: null, output: `${output}\ntimed out after ${Math.round(timeoutMs / 60_000)} minutes` });
    }, timeoutMs);
    const collect = (chunk: Buffer) => void (output = (output + chunk.toString()).slice(-4000));
    proc.stdout.on('data', collect);
    proc.stderr.on('data', collect);
    proc.on('error', (error) => {
      clearTimeout(timer);
      resolve({
        code: null,
        output: (error as NodeJS.ErrnoException).code === 'ENOENT' ? `${command} not found` : error.message,
      });
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

const lastLine = (output: string): string => output.trim().split('\n').filter(Boolean).pop() ?? 'no output';

/** The first python of 3.11+ on PATH, for machines without uv. */
async function findPython(): Promise<string | undefined> {
  for (const name of PYTHONS) {
    if (!onPath(name)) continue;
    const result = await run(name, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)'], 10_000);
    if (result.code === 0) return name;
  }
  return undefined;
}

/** Creates the engine's environment and installs its packages. */
export async function installRuntime(engine: Engine): Promise<Outcome> {
  const runtime = RUNTIMES[engine];
  const venv = venvDir(engine);
  const python = pythonPath(engine);
  try {
    mkdirSync(dataDir(), { recursive: true });
    rmSync(venv, { recursive: true, force: true });
  } catch (error) {
    return { error: `Cannot use ${dataDir()}: ${(error as Error).message}` };
  }

  let installed: RunResult;
  if (onPath('uv')) {
    const made = await run('uv', ['venv', '--python', '3.12', venv], INSTALL_TIMEOUT_MS);
    if (made.code !== 0) return { error: `uv venv failed: ${lastLine(made.output)}` };
    installed = await run('uv', ['pip', 'install', '--python', python, ...runtime.packages], INSTALL_TIMEOUT_MS);
  } else {
    const base = await findPython();
    if (!base) return { error: 'Python 3.11 or newer is needed: brew install uv (or python)' };
    const made = await run(base, ['-m', 'venv', venv], INSTALL_TIMEOUT_MS);
    if (made.code !== 0) return { error: `venv failed: ${lastLine(made.output)}` };
    installed = await run(python, ['-m', 'pip', 'install', '--quiet', ...runtime.packages], INSTALL_TIMEOUT_MS);
  }
  if (installed.code !== 0) return { error: `pip install failed: ${lastLine(installed.output)}` };

  const check = await run(python, ['-c', `import ${runtime.module}`], 60_000);
  if (check.code !== 0) return { error: `${runtime.module} does not import: ${lastLine(check.output)}` };
  writeFileSync(join(venv, READY_MARK), new Date().toISOString());
  return { ok: true };
}

/** Downloads a model: an MLX one from Hugging Face into its cache, a sherpa one from GitHub into the models folder. */
export async function downloadModel(model: SttModel, custom?: string): Promise<Outcome> {
  if (model.engine === 'mlx') {
    if (!runtimeReady('mlx')) return { error: 'Install the MLX engine first' };
    const fetched = await run(
      pythonPath('mlx'),
      [
        '-c',
        "import sys; from huggingface_hub import snapshot_download; snapshot_download(sys.argv[1], allow_patterns=['*.json', '*.safetensors', '*.model', '*.txt'])",
        model.repo ?? '',
      ],
      DOWNLOAD_TIMEOUT_MS,
      { HF_HUB_DISABLE_PROGRESS_BARS: '1' },
    );
    return fetched.code === 0 ? { ok: true } : { error: lastLine(fetched.output) };
  }

  const dir = modelsFolder(custom);
  const archive = join(dir, `${sherpaFolder(model)}.tar.bz2.part`);
  try {
    mkdirSync(dir, { recursive: true });
  } catch (error) {
    return { error: `Cannot create ${dir}: ${(error as Error).message}` };
  }
  const fetched = await run(
    'curl',
    ['-fL', '--silent', '--show-error', '-o', archive, model.url ?? ''],
    DOWNLOAD_TIMEOUT_MS,
  );
  if (fetched.code !== 0) {
    rmSync(archive, { force: true });
    return { error: lastLine(fetched.output) };
  }
  // Unpack beside the final place and rename, so a broken unpack is never picked up as a model.
  const staging = join(dir, `${sherpaFolder(model)}.part`);
  try {
    rmSync(staging, { recursive: true, force: true });
    mkdirSync(staging);
    const unpacked = await run('tar', ['xjf', archive, '-C', staging], DOWNLOAD_TIMEOUT_MS);
    if (unpacked.code !== 0) return { error: `tar failed: ${lastLine(unpacked.output)}` };
    const target = join(dir, sherpaFolder(model));
    rmSync(target, { recursive: true, force: true });
    renameSync(join(staging, sherpaFolder(model)), target);
    return { ok: true };
  } catch (error) {
    return { error: (error as Error).message };
  } finally {
    rmSync(archive, { force: true });
    rmSync(staging, { recursive: true, force: true });
  }
}
