import { describe, expect, test } from 'bun:test';
import { parseOptions } from './options.ts';
import { ACTIONS, changed, defaults, PICKERS, ROWS, speechModelId, toggle, windowLabel } from './settings.ts';

describe('settings', () => {
  test('defaults follow the options', () => {
    const settings = defaults(
      parseOptions({ model: 'p/m', speechModel: 'sherpa-en-160', reviewWindow: 3, chunkMs: 160 }),
    );
    expect(settings).toMatchObject({
      model: 'p/m',
      speechModel: 'sherpa-en-160',
      review: true,
      reviewWindow: 3,
      chunkMs: 160,
      mic: '',
    });
  });

  test('an empty speech model follows the platform', () => {
    const settings = defaults(parseOptions(undefined));
    expect(speechModelId(settings, 'darwin', 'arm64')).toBe('mlx-en-4bit');
    expect(speechModelId(settings, 'linux', 'x64')).toBe('sherpa-en-560');
    expect(speechModelId({ ...settings, speechModel: 'sherpa-en-1120' }, 'darwin', 'arm64')).toBe('sherpa-en-1120');
  });

  test('every row is an action, a picker or a toggle', () => {
    for (const row of ROWS.filter((row) => !ACTIONS.has(row.key))) {
      const base = defaults(parseOptions(undefined));
      const changed = toggle(base, row.key, 'toggle');
      expect(PICKERS.has(row.key) ? changed === base : changed !== base).toBe(true);
    }
  });

  test('changed lists what differs from the defaults', () => {
    const base = defaults(parseOptions({ model: 'p/m' }));
    expect(changed(base, base)).toEqual([]);
    expect(changed({ ...base, mic: 'USB', review: false }, base).sort()).toEqual(['mic', 'review']);
    // a value set back to the default no longer counts
    expect(changed({ ...base, model: 'p/m' }, base)).toEqual([]);
  });

  test('reset is the only action and no picker', () => {
    expect([...ACTIONS]).toEqual(['reset']);
    expect(PICKERS.has('reset')).toBe(false);
  });

  test('h and l set a toggle explicitly', () => {
    const base = defaults(parseOptions(undefined));
    expect(toggle(base, 'review', 'left').review).toBe(false);
    expect(toggle(base, 'review', 'right').review).toBe(true);
  });

  test('Enter sends is a toggle row', () => {
    const base = defaults(parseOptions(undefined));
    expect(base.enterSends).toBe(true);
    expect(toggle(base, 'enterSends', 'toggle').enterSends).toBe(false);
    expect(toggle(base, 'enterSends', 'left').enterSends).toBe(false);
  });

  test('window labels', () => {
    expect(windowLabel(0)).toBe('all sentences');
    expect(windowLabel(1)).toBe('last sentence');
    expect(windowLabel(3)).toBe('last 3 sentences');
  });
});
