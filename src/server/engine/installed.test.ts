import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { modelById } from '../../shared/models.ts';
import { sherpaFolder } from '../../shared/sidecar.ts';
import { defined } from '../../tests/helpers.ts';
import { modelPath, modelsFolder } from './installed.ts';

describe('installed models', () => {
  let dir: string;
  let hf: string | undefined;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'stt-installed-'));
    hf = process.env.HF_HOME;
    process.env.HF_HOME = join(dir, 'hf');
  });
  afterEach(() => {
    if (hf === undefined) delete process.env.HF_HOME;
    else process.env.HF_HOME = hf;
    rmSync(dir, { recursive: true, force: true });
  });
  const touch = (...parts: string[]) => {
    mkdirSync(join(dir, ...parts.slice(0, -1)), { recursive: true });
    writeFileSync(join(dir, ...parts), 'x');
  };

  test('an MLX model is its Hugging Face snapshot once the weights and config are there', () => {
    const model = defined(modelById('mlx-en'));
    expect(modelPath(model)).toBeUndefined();
    touch('hf', 'hub', 'models--nvidia--nemotron-speech-streaming-en-0.6b', 'snapshots', 'abc', 'config.json');
    expect(modelPath(model)).toBeUndefined();
    touch('hf', 'hub', 'models--nvidia--nemotron-speech-streaming-en-0.6b', 'snapshots', 'abc', 'model.safetensors');
    expect(modelPath(model)).toBe(
      join(dir, 'hf', 'hub', 'models--nvidia--nemotron-speech-streaming-en-0.6b', 'snapshots', 'abc'),
    );
  });

  test('a sherpa model is its unpacked folder with an encoder', () => {
    const model = defined(modelById('sherpa-en-560'));
    const folder = sherpaFolder(model);
    expect(modelPath(model, dir)).toBeUndefined();
    touch(folder, 'tokens.txt');
    expect(modelPath(model, dir)).toBeUndefined();
    touch(folder, 'encoder.int8.onnx');
    expect(modelPath(model, dir)).toBe(join(dir, folder));
  });

  test('the models folder option wins, and ~ is expanded', () => {
    expect(modelsFolder('/somewhere')).toBe('/somewhere');
    expect(modelsFolder('~/models').endsWith('/models')).toBe(true);
    expect(modelsFolder().endsWith('opencode-stt/models')).toBe(true);
  });
});
