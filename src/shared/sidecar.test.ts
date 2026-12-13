import { describe, expect, test } from 'bun:test';
import { defined } from '../tests/helpers.ts';
import { modelById } from './models.ts';
import { parseLine, sherpaFolder, sidecarArgs } from './sidecar.ts';

describe('sidecar protocol', () => {
  test('lines become messages', () => {
    expect(parseLine('{"type": "ready"}')).toEqual({ type: 'ready' });
    expect(parseLine('{"type": "partial", "text": "hello wor"}')).toEqual({ type: 'partial', text: 'hello wor' });
    expect(parseLine('{"type":"final","text":""}')).toEqual({ type: 'final', text: '' });
    expect(parseLine('{"type": "error", "message": "boom"}')).toEqual({ type: 'error', message: 'boom' });
  });

  test('anything else is ignored', () => {
    expect(parseLine('Fetching 6 files: 100%')).toBeUndefined();
    expect(parseLine('{not json')).toBeUndefined();
    expect(parseLine('{"type": "partial"}')).toBeUndefined();
    expect(parseLine('{"type": "other"}')).toBeUndefined();
    expect(parseLine('')).toBeUndefined();
  });
});

describe('sidecar arguments', () => {
  test('an MLX English model gets the chunk size and no language', () => {
    expect(sidecarArgs(defined(modelById('mlx-en')), { path: '/snap', chunkMs: 560, language: 'en-US' })).toEqual([
      '--engine',
      'mlx',
      '--model',
      '/snap',
      '--chunk-ms',
      '560',
    ]);
  });

  test('an MLX multilingual model also gets the language', () => {
    expect(sidecarArgs(defined(modelById('mlx-35-8bit')), { path: '/snap', chunkMs: 160, language: 'nl-NL' })).toEqual([
      '--engine',
      'mlx',
      '--model',
      '/snap',
      '--chunk-ms',
      '160',
      '--language',
      'nl-NL',
    ]);
  });

  test('a sherpa model only needs its folder: the chunk size is built in', () => {
    expect(sidecarArgs(defined(modelById('sherpa-en-560')), { path: '/m/x', chunkMs: 160, language: 'en-US' })).toEqual(
      ['--engine', 'sherpa', '--model-dir', '/m/x'],
    );
    expect(sherpaFolder(defined(modelById('sherpa-en-560')))).toBe(
      'sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25',
    );
  });
});
