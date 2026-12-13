import type { Shared } from '../types.ts';

declare global {
  // The one dictation of this process lives here, whichever copy of the plugin an RPC call lands in.
  var __opencodeSttServer: Shared | undefined;
}

export const processState = (): Shared => {
  globalThis.__opencodeSttServer ??= {};
  return globalThis.__opencodeSttServer;
};
