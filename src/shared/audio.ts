import { field } from './values.ts';

export type Backend = 'coreaudio' | 'pulseaudio' | 'default';

export interface InputDevice {
  /** Passed to sox. */
  name: string;
  /** Shown in the picker. */
  label: string;
}

export const SAMPLE_RATE = 16000;
const BYTES_PER_SAMPLE = 2;
export const BYTES_PER_SECOND = SAMPLE_RATE * BYTES_PER_SAMPLE;

export function recordArgs(backend: Backend, mic: string | undefined): string[] {
  if (backend === 'pulseaudio') return ['-t', 'pulseaudio', mic || 'default'];
  if (backend === 'coreaudio' && mic) return ['-t', 'coreaudio', mic];
  return ['-d'];
}

/** Raw 16 kHz mono 16-bit samples on stdout: the plugin measures the level and passes the samples on to the sidecar. */
export function outputArgs(): string[] {
  return ['-t', 'raw', '-r', String(SAMPLE_RATE), '-c', '1', '-b', '16', '-e', 'signed-integer', '-'];
}

export function parsePactlSources(json: string): InputDevice[] {
  const data: unknown = JSON.parse(json);
  return (Array.isArray(data) ? data : []).flatMap((source: unknown): InputDevice[] => {
    const name = field(source, 'name');
    const description = field(source, 'description');
    if (!name || String(name).endsWith('.monitor')) return [];
    return [{ name: String(name), label: description ? `${description} (${name})` : String(name) }];
  });
}

/** Root mean square of 16-bit little-endian samples, 0..1. */
export function pcmRms(pcm: Uint8Array): number {
  const samples = pcm.length >> 1;
  if (samples === 0) return 0;
  const view = new DataView(pcm.buffer, pcm.byteOffset, samples * BYTES_PER_SAMPLE);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const value = view.getInt16(i * BYTES_PER_SAMPLE, true) / 32768;
    sum += value * value;
  }
  return Math.sqrt(sum / samples);
}

/** A 0..1 meter value: -60 dBFS is empty, -15 dBFS is full, so a quiet microphone still moves the bar. */
export function levelOf(rms: number): number {
  if (!(rms > 0)) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(rms) + 60) / 45));
}

export const seconds = (bytes: number): number => bytes / BYTES_PER_SECOND;
