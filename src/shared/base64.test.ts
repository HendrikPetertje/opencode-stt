import { describe, expect, test } from 'bun:test';
import { toBase64 } from './base64.ts';

describe('toBase64', () => {
  test('matches Buffer for every padding length', () => {
    for (const length of [0, 1, 2, 3, 4, 5, 100, 3201]) {
      const bytes = Uint8Array.from({ length }, (_, i) => (i * 37 + 11) & 255);
      expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
    }
  });
});
