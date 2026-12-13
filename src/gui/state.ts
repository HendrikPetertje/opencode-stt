import type { MountedSession } from '@opencode/plugin/gui';
import { Stt } from '../rpc.ts';
import { isServerState, type ServerState } from '../shared/dictation.ts';
import { field } from '../shared/values.ts';
import type { Ctx } from './declarations.ts';

/** A session as far as the state needs it: a mounted one has a directory, the others in the list only an ID. */
export type Session = (Pick<MountedSession, 'id'> & Partial<Pick<MountedSession, 'directory'>>) | undefined;

export const errorText = (error: unknown) => String(field(error, 'message') ?? error);

/** The store, the RPC glue and the server's events. `dispose` stops the subscriptions. */
export function createState(ctx: Ctx) {
  const [store, update] = ctx.storage.memory('opencode-stt', {
    initial: { states: {} as Record<string, ServerState>, now: Date.now(), startedAt: 0, mine: '' },
  });
  const rpc = () => ctx.client.rpc(Stt);
  const chimeOn = () => ctx.stores.prefs.value.chime !== false;
  const key = (session: Session) => session?.id ?? 'home';

  const apply = (session: Session, state: ServerState) => update((d) => void (d.states[key(session)] = state));
  const refresh = async (session: Session) => {
    try {
      const state = await rpc().state({ sessionID: session?.id });
      if (isServerState(state)) apply(session, state);
    } catch {
      // The server registers its RPC a moment after start; the next event retries.
    }
  };
  /** The state of any session: the phase, the settings and the models are the same in all of them. */
  const live = () => Object.values(store.states)[0];
  const toast = (title: string, variant: 'default' | 'success' | 'error' = 'default', description?: string) =>
    ctx.toast.show({ variant, title, description });

  const unsubscribers: (() => void)[] = [];
  /** RPC events arrive as `{ type, data, … }`; handlers get `data`. */
  const listen = (name: 'status' | 'text' | 'changed', handler: (data: unknown) => void) => {
    try {
      unsubscribers.push(rpc().events.on(name, (envelope) => handler(envelope.data)));
    } catch {}
  };
  listen('changed', () => {
    const current = ctx.sessions.current();
    void refresh(current);
    for (const id of Object.keys(store.states)) {
      if (id === 'home' || id === current?.id) continue;
      const other = ctx.sessions.list().find((s) => s.id === id);
      if (other) void refresh(other);
    }
  });
  const ticker = setInterval(() => {
    if ((live()?.phase ?? 'idle') !== 'idle') update((d) => void (d.now = Date.now()));
  }, 500);
  void refresh(ctx.sessions.current());

  return {
    ctx,
    store,
    update,
    rpc,
    chimeOn,
    key,
    refresh,
    live,
    toast,
    listen,
    dispose: () => {
      clearInterval(ticker);
      for (const off of unsubscribers) off();
    },
  };
}

export type State = ReturnType<typeof createState>;
