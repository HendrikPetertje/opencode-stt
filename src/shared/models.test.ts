import { describe, expect, test } from 'bun:test';
import { defined } from '../tests/helpers.ts';
import {
  archiveFolder,
  defaultModelId,
  engineSupported,
  MODELS,
  modelById,
  modelTitle,
  RUNTIMES,
  repoCacheName,
} from './models.ts';

describe('speech models', () => {
  test('ids are unique and every model has what its engine needs', () => {
    expect(new Set(MODELS.map((model) => model.id)).size).toBe(MODELS.length);
    for (const model of MODELS) {
      expect(RUNTIMES[model.engine]).toBeDefined();
      if (model.engine === 'mlx') expect(model.repo).toContain('/');
      else expect(model.url).toMatch(/\.tar\.bz2$/);
    }
  });

  test('lookup', () => {
    expect(modelById('mlx-en')?.repo).toBe('nvidia/nemotron-speech-streaming-en-0.6b');
    expect(modelById('nope')).toBeUndefined();
  });

  test('MLX needs Apple Silicon, the default follows', () => {
    expect(engineSupported('mlx', 'darwin', 'arm64')).toBe(true);
    expect(engineSupported('mlx', 'darwin', 'x64')).toBe(false);
    expect(engineSupported('mlx', 'linux', 'arm64')).toBe(false);
    expect(engineSupported('sherpa', 'linux', 'x64')).toBe(true);
    expect(defaultModelId('darwin', 'arm64')).toBe('mlx-en-4bit');
    expect(defaultModelId('linux', 'x64')).toBe('sherpa-en-560');
    expect(modelById(defaultModelId('linux', 'x64'))).toBeDefined();
  });

  test('picker titles are short and carry the size', () => {
    expect(modelTitle(defined(modelById('mlx-en-4bit')))).toBe('Nemotron 3.0 English · 618 MB');
    expect(modelTitle(defined(modelById('mlx-35-8bit')))).toBe('Nemotron 3.5 multilingual · 756 MB');
    expect(modelTitle(defined(modelById('sherpa-en-560')))).toBe('Nemotron 3.0 English 560 ms · 464 MB');
    for (const model of MODELS) expect(modelTitle(model).length).toBeLessThan(45);
    expect(new Set(MODELS.map(modelTitle)).size).toBe(MODELS.length);
  });

  test('names derived from the repository and the archive', () => {
    expect(repoCacheName('nvidia/nemotron-speech-streaming-en-0.6b')).toBe(
      'models--nvidia--nemotron-speech-streaming-en-0.6b',
    );
    expect(archiveFolder('https://x/y/sherpa-onnx-a-560ms.tar.bz2')).toBe('sherpa-onnx-a-560ms');
  });
});
