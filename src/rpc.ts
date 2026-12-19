import { Rpc } from '@opencode/plugin/rpc';

const object = { type: 'object' } as const;

/**
 * The server owns everything about dictation except the microphone and the prompt: the speech engine, the review,
 * the settings, the cost and the recordings. A client (the TUI, the desktop window) captures audio, pushes it with
 * `audio`, and shows the text of the `text` events in the prompt. `normalize` is the review call itself.
 */
export const Stt = Rpc.define({
  id: 'opencode-stt',
  methods: {
    config: { input: object, output: object },
    normalize: { input: object, output: object },
    state: { input: object, output: object },
    start: { input: object, output: object },
    audio: { input: object, output: object },
    finish: { input: object, output: object },
    cancel: { input: object, output: object },
    install: { input: object, output: object },
    setSetting: { input: object, output: object },
    resetSettings: { input: object, output: object },
    removeRecording: { input: object, output: object },
    markInserted: { input: object, output: object },
    fail: { input: object, output: object },
    adopt: { input: object, output: object },
    configFile: { input: object, output: object },
  },
  events: {
    status: { schema: object },
    text: { schema: object },
    changed: { schema: object },
  },
});
