/**
 * opencode-stt, TUI part: records with sox, streams the audio to a local Nemotron speech engine and writes the text
 * into your prompt while you speak. Finished sentences can be reviewed by a model through the server part. The sidebar
 * widget lists the latest recordings and the session's cost; the modal (click the widget, /stt, <leader>v) lists them
 * all with a preview and has the settings. The pieces live in src/tui.
 */
import { Plugin } from '@opencode/plugin/tui';
import { setupApp } from './src/tui/app.tsx';

export default Plugin.define({ id: 'opencode-stt.tui', setup: setupApp });
