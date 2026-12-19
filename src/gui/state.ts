import { isServerState, type ServerState } from '../shared/dictation.ts';
import { field } from '../shared/values.ts';

/** The id of the server half's RPC (src/rpc.ts) and the names of its methods. */
export const RPC_ID = 'opencode-stt';
export type RpcMethod =
  | 'state'
  | 'start'
  | 'audio'
  | 'finish'
  | 'cancel'
  | 'install'
  | 'setSetting'
  | 'resetSettings'
  | 'removeRecording'
  | 'markInserted'
  | 'adopt';

/** What this window remembers itself: how it looks and sounds. */
export interface Prefs {
  /** Hide the Dictate pill while idle (it always shows while dictating). */
  hideIdle: boolean;
  chime: boolean;
}
export const DEFAULT_PREFS: Prefs = { hideIdle: false, chime: true };

/** A session as far as the state needs it: the routed one has a directory, the others in a list only an ID. */
export interface SessionRef {
  id: string;
  directory?: string;
}

export const errorText = (error: unknown) => String(field(error, 'message') ?? error);

/** The RPC wraps a reply; read the first of the places it may sit in that is a server state. */
const stateIn = (reply: unknown): ServerState | undefined =>
  [reply, field(reply, 'output'), field(reply, 'data'), field(reply, 'result')].find(isServerState);

/** The RPC wraps an event's payload; the payload may also be the event's data itself. */
export const eventPayload = (event: unknown): unknown => {
  const data = field(event, 'data');
  return typeof field(data, 'data') === 'undefined' ? data : field(data, 'data');
};

/** The per-session server state, this window's prefs, the RPC glue and the clock. */
export function createState(ctx: WindowContext) {
  const Server = ctx.GetService('Server');
  const Sessions = ctx.GetService('Sessions');
  const Toast = ctx.GetService('Toast');
  const Store = ctx.GetService('Store');
  const changed = ctx.CreateSignal();
  const prefsStore = Store.Value<Prefs>('prefs', DEFAULT_PREFS);
  const states: Record<string, ServerState> = {};
  const requested = new Set<string>();
  const clock = { now: Date.now(), startedAt: 0, mine: '' };

  const key = (session: SessionRef | undefined) => session?.id ?? 'home';
  const routed = (): SessionRef | undefined => {
    const session = Sessions.Routed();
    return session ? { id: session.id, directory: session.directory } : undefined;
  };
  const prefs = (): Prefs => ({ ...DEFAULT_PREFS, ...prefsStore.Get() });
  const setPref = <K extends keyof Prefs>(name: K, value: Prefs[K]) => {
    prefsStore.Set({ ...prefs(), [name]: value });
    changed.Fire();
  };

  const toast = (title: string, variant: 'default' | 'success' | 'error' = 'default', description?: string) =>
    void Toast.Show({ title, description, variant });

  const rpc = async (method: RpcMethod, input: Record<string, unknown> = {}) => {
    const reply = await Server.RpcAsync(RPC_ID, method, input);
    if (!reply.ok) throw new Error(reply.error ?? `HTTP ${reply.status}`);
    // The host wraps a method's result as `{ output }`.
    const output = field(reply.json, 'output');
    return output === undefined ? reply.json : output;
  };
  const refresh = async (session: SessionRef | undefined) => {
    try {
      const state = stateIn(await rpc('state', { sessionID: session?.id }));
      if (state) {
        states[key(session)] = state;
        changed.Fire();
      }
    } catch {
      // The server registers its RPC a moment after start; the next event retries.
    }
  };
  /** Fetches what is on screen once, from a render. */
  const ensure = (session: SessionRef | undefined) => {
    if (requested.has(key(session))) return;
    requested.add(key(session));
    task.spawn(() => refresh(session));
  };
  /** The state of any session: the phase, the settings and the models are the same in all of them. */
  const live = (): ServerState | undefined => Object.values(states)[0];

  /** Listens to one of the server's RPC events; the handler gets the event's payload. */
  const listen = (name: 'status' | 'text' | 'changed', handler: (payload: unknown) => void) =>
    Server.OnEvent(`rpc.${RPC_ID}.${name}`).Connect((event) => handler(eventPayload(event)));
  listen('changed', () => {
    const current = routed();
    void refresh(current);
    for (const id of Object.keys(states)) {
      if (id === 'home' || id === current?.id) continue;
      const other = Sessions.List().find((s) => s.id === id);
      if (other) void refresh({ id: other.id, directory: other.directory });
    }
  });
  Sessions.RoutedChanged.Connect(() => ensure(routed()));

  const tick = () => {
    if ((live()?.phase ?? 'idle') !== 'idle') {
      clock.now = Date.now();
      changed.Fire();
    }
    task.delay(0.5, tick);
  };
  task.delay(0.5, tick);

  return {
    ctx,
    clock,
    key,
    routed,
    prefs,
    setPref,
    toast,
    rpc,
    refresh,
    ensure,
    live,
    listen,
    state: (session: SessionRef | undefined) => states[key(session)],
    /** Updates every known state in place, for the server's `status` events. */
    patchAll: (patch: Partial<ServerState>) => {
      for (const state of Object.values(states)) Object.assign(state, patch);
      changed.Fire();
    },
    version: () => changed.Version(),
    redraw: () => changed.Fire(),
  };
}

export type App = ReturnType<typeof createState>;
