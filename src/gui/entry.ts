/**
 * Voice dictation desktop part: a Dictate pill above the prompt, a Voice tab with the recordings, a settings dialog,
 * and a Dictate button on the start screen. It records with the host's microphone, sends the audio to the server
 * through the RPC in src/rpc.ts and writes the text it gets back into the prompt. `bun run build` bundles this file
 * into gui/init.js, the entry named by gui/plugin.toml.
 */
import plugin from '@opencode/plugin';
import { setupApp } from './app.ts';

declare const module: { exports: unknown };

module.exports = plugin.defineWindow(setupApp);
