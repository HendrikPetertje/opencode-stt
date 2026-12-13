import { describe, expect, test } from 'bun:test';
import { BYTES_PER_SECOND, levelOf, outputArgs, parsePactlSources, pcmRms, recordArgs, seconds } from './audio.ts';

const pcm = (...samples: number[]) => {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (const [i, sample] of samples.entries()) view.setInt16(i * 2, sample, true);
  return bytes;
};

describe('sox', () => {
  test('input per backend', () => {
    expect(recordArgs('coreaudio', undefined)).toEqual(['-d']);
    expect(recordArgs('coreaudio', 'MacBook Pro Microphone')).toEqual(['-t', 'coreaudio', 'MacBook Pro Microphone']);
    expect(recordArgs('pulseaudio', undefined)).toEqual(['-t', 'pulseaudio', 'default']);
    expect(recordArgs('default', 'x')).toEqual(['-d']);
  });

  test('output is raw 16 kHz mono 16-bit on stdout', () => {
    expect(outputArgs()).toEqual(['-t', 'raw', '-r', '16000', '-c', '1', '-b', '16', '-e', 'signed-integer', '-']);
  });

  test('pactl sources skip monitors', () => {
    const json = JSON.stringify([
      { name: 'mic', description: 'Mic' },
      { name: 'out.monitor', description: 'Monitor' },
      { name: 'plain' },
    ]);
    expect(parsePactlSources(json)).toEqual([
      { name: 'mic', label: 'Mic (mic)' },
      { name: 'plain', label: 'plain' },
    ]);
  });
});

describe('levels', () => {
  test('rms of silence, a full-scale square wave and a half-scale one', () => {
    expect(pcmRms(pcm(0, 0, 0, 0))).toBe(0);
    expect(pcmRms(pcm(32767, -32768, 32767, -32768))).toBeCloseTo(1, 3);
    expect(pcmRms(pcm(16384, -16384))).toBeCloseTo(0.5, 3);
    expect(pcmRms(new Uint8Array(0))).toBe(0);
  });

  test('a trailing odd byte is ignored', () => {
    const bytes = new Uint8Array([...pcm(16384), 7]);
    expect(pcmRms(bytes)).toBeCloseTo(0.5, 3);
  });

  test('the meter: empty at -60 dB, full at -15 dB, a quiet voice in between', () => {
    expect(levelOf(0)).toBe(0);
    expect(levelOf(0.0005)).toBe(0);
    expect(levelOf(0.178)).toBeCloseTo(1, 1);
    expect(levelOf(1)).toBe(1);
    expect(levelOf(0.01)).toBeGreaterThan(0.3);
    expect(levelOf(0.01)).toBeLessThan(0.6);
    expect(levelOf(Number.NaN)).toBe(0);
  });
});

describe('seconds', () => {
  test('bytes to seconds', () => {
    expect(seconds(BYTES_PER_SECOND * 3)).toBe(3);
    expect(seconds(BYTES_PER_SECOND / 2)).toBe(0.5);
  });
});
