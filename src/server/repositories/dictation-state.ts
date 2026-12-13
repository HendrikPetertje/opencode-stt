import type { CostTotal } from '../../shared/cost.ts';
import type { Recording } from '../../shared/recording.ts';
import type { Settings } from '../../shared/settings.ts';
import { logError } from '../../utils/log.ts';
import type { Deps, Dictation } from '../types.ts';

/** A new dictation, reading what an earlier run remembered (settings, cost, recordings) from the storage. */
export function createDictation(deps: Deps): Dictation {
  const d: Dictation = {
    deps,
    options: deps.options,
    overrides: {},
    costs: {},
    history: {},
    phase: 'idle',
    ready: false,
    busy: '',
    counter: 0,
    takeCounter: 0,
    loaded: Promise.resolve(),
  };
  d.loaded = (async () => {
    try {
      d.overrides = ((await deps.storage.get('settings')) as Partial<Settings> | undefined) ?? {};
      d.costs = ((await deps.storage.get('cost')) as Record<string, CostTotal> | undefined) ?? {};
      d.history = ((await deps.storage.get('recordings')) as Record<string, Recording[]> | undefined) ?? {};
    } catch (error) {
      logError('dictation: loading stored state', error);
    }
  })();
  return d;
}
