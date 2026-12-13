/**
 * opencode-stt, server part: serves the plugin options to the clients over RPC, runs the speech engine and the
 * review of transcripts with a model from the user's own OpenCode providers, and remembers the settings, the cost and
 * the recordings. The clients only capture audio and show text. See README.md.
 *
 *   { "package": "./configured-plugins/opencode-stt", "options": { "model": "github-copilot/claude-haiku-5.5" } }
 *
 * This file only wires the parts in src/server together.
 */
import { Plugin } from '@opencode/plugin';
import { createServer } from './src/server/context.ts';
import { registerRpc } from './src/server/controllers/rpc.ts';

export default Plugin.define({
  id: 'opencode-stt',
  async setup(ctx) {
    const server = await createServer(ctx);
    const rpc = await registerRpc(server);

    return async () => {
      await Promise.allSettled([server.reviewer?.dispose(), rpc.dispose()]);
    };
  },
});
