import { describe, expect, test } from 'bun:test';
import { parseModel, parseOptions, speechModelOf } from './options.ts';

describe('options', () => {
  test('defaults', () => {
    expect(parseOptions(undefined)).toMatchObject({
      language: 'en-US',
      chunkMs: 560,
      review: false,
      reviewWindow: 2,
      enterSends: true,
      keybind: '<leader>v',
      recordKeybind: 'ctrl+r',
      submitKeybind: '<leader>r',
    });
    expect(parseOptions(undefined).model).toBeUndefined();
    expect(parseOptions(undefined).speechModel).toBeUndefined();
  });

  test('model must be provider/model', () => {
    expect(parseOptions({ model: 'github-copilot/claude-haiku-5.5' }).model).toBe('github-copilot/claude-haiku-5.5');
    expect(parseOptions({ model: 'haiku' }).model).toBeUndefined();
    expect(parseModel('openrouter/anthropic/claude-haiku')).toEqual({
      providerID: 'openrouter',
      id: 'anthropic/claude-haiku',
    });
    expect(parseModel('/x')).toBeUndefined();
    expect(parseModel('x/')).toBeUndefined();
  });

  test('review is on once a reviewer model is set, unless switched off', () => {
    expect(parseOptions({ model: 'p/m' }).review).toBe(true);
    expect(parseOptions({ model: 'p/m', review: false }).review).toBe(false);
    expect(parseOptions({ review: true }).review).toBe(true);
  });

  test('Enter sends while recording unless switched off', () => {
    expect(parseOptions({ enterSends: false }).enterSends).toBe(false);
    expect(parseOptions({}).enterSends).toBe(true);
  });

  test('the review window is 0 (all) to 4', () => {
    expect(parseOptions({ reviewWindow: 0 }).reviewWindow).toBe(0);
    expect(parseOptions({ reviewWindow: 4 }).reviewWindow).toBe(4);
    expect(parseOptions({ reviewWindow: 7 }).reviewWindow).toBe(2);
  });

  test('the speech model falls back to the platform default', () => {
    expect(speechModelOf(parseOptions(undefined), 'darwin', 'arm64')).toBe('mlx-en-4bit');
    expect(speechModelOf(parseOptions(undefined), 'linux', 'x64')).toBe('sherpa-en-560');
    expect(speechModelOf(parseOptions({ speechModel: 'sherpa-en-160' }), 'darwin', 'arm64')).toBe('sherpa-en-160');
  });

  test('overrides', () => {
    expect(parseOptions({ language: 'nl-NL', chunkMs: 1120 })).toMatchObject({ language: 'nl-NL', chunkMs: 1120 });
  });
});
