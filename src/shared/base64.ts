const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Base64 of some bytes. The desktop's script runtime has no `btoa`, so the window encodes by hand. */
export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    const group = (a << 16) | (b << 8) | c;
    parts.push(
      ALPHABET[(group >> 18) & 63] ?? '',
      ALPHABET[(group >> 12) & 63] ?? '',
      i + 1 < bytes.length ? (ALPHABET[(group >> 6) & 63] ?? '') : '=',
      i + 2 < bytes.length ? (ALPHABET[group & 63] ?? '') : '=',
    );
  }
  return parts.join('');
}
