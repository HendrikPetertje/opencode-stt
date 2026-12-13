/**
 * Voice dictation, desktop part. The window captures the microphone (browser audio, 16 kHz) and pushes it to the
 * server, which runs the speech engine and the review; the text it reports is written into the prompt while you
 * speak. There is no Node here: everything else goes through the RPC in src/rpc.ts. The parts live in src/gui; this
 * file is only the entry the vite build bundles.
 *
 *  - header button: opens the Voice tab in the side region (recordings, a settings button at the bottom)
 *  - Home screen: a Dictate button above the prompt (no composer there; the first chat adopts the recording), with a
 *    settings gear on hover
 *  - pill above the prompt: starts a recording; while recording it shows the animation and a clock, and hovering the
 *    animation turns it into a red stop button
 */
import { Plugin } from '@opencode/plugin/gui';
import { setupApp } from './src/gui/app.tsx';
import { declarations } from './src/gui/declarations.ts';

export default Plugin.define({ ...declarations, setup: setupApp });
