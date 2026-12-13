import type { Pipeline } from './pipeline.ts';
import type { State } from './state.ts';

const ENTER_PRIORITY = 100;

/** The key layer: record, send, cancel and open the settings. `bind` is the default; cli.json overrides it by id. */
export function registerCommands(
  state: State,
  pipeline: Pipeline,
  open: (sessionID: string | undefined) => void,
): void {
  const { ui } = state;
  state.context.keymap.layer(() => ({
    mode: 'global',
    commands: [
      {
        id: 'opencode-stt.record',
        title: 'Voice: record / stop',
        group: 'Voice',
        bind: ui.options.recordKeybind,
        palette: true,
        slash: { name: 'stt-record' },
        run: pipeline.record,
      },
      {
        id: 'opencode-stt.submit',
        title: 'Voice: stop and send',
        group: 'Voice',
        bind: ui.options.submitKeybind,
        palette: true,
        slash: { name: 'stt-submit' },
        run: pipeline.submit,
      },
      {
        id: 'opencode-stt.cancel',
        title: 'Voice: cancel recording',
        group: 'Voice',
        palette: true,
        slash: { name: 'stt-stop' },
        run: pipeline.cancel,
      },
      {
        id: 'opencode-stt.open',
        title: 'Voice: settings',
        group: 'Voice',
        bind: ui.options.keybind,
        palette: true,
        slash: { name: 'stt' },
        run: () => open(state.viewSession()),
      },
    ],
    bindings: ['opencode-stt.record', 'opencode-stt.submit', 'opencode-stt.open'],
  }));

  // Enter, only while recording (and when the setting is on), stops and sends like the submit key. In its own layer
  // with a high priority so the prompt does not submit the half-finished text first; the rest of the time Enter is
  // left alone.
  state.context.keymap.layer(() => ({
    mode: 'global',
    priority: ENTER_PRIORITY,
    enabled: () => ui.phase === 'recording' && state.settings().enterSends,
    commands: [{ bind: 'return', run: pipeline.submit }],
  }));
}
