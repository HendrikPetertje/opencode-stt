/**
 * Everything the TUI half keeps, now that the server owns the settings, the cost and the recordings: a copy of what the
 * server last reported per session (refreshed on its `changed` event), the transient state of this window (recording
 * phase, meter level, spinner frame), and the one setting that belongs to this terminal UI only (the footer icon).
 */
import type { Plugin } from '@opencode/plugin/tui';
import { Stt } from '../rpc.ts';
import type { CostTotal } from '../shared/cost.ts';
import { isRpcUnavailable, isServerState, type Phase, type ServerState, statusEvent } from '../shared/dictation.ts';
import { type Options, parseOptions } from '../shared/options.ts';
import type { Recording } from '../shared/recording.ts';
import { defaults, type Settings } from '../shared/settings.ts';
import { isRecord } from '../shared/values.ts';
import { logError } from '../utils/log.ts';

export type Context = Plugin.Context;
export type { Phase };
export type Variant = 'info' | 'success' | 'warning' | 'error';

/**
 * Stand-in session for recordings made on the home screen, before the chat exists. They are moved to the new session
 * as soon as the route shows it (`adoptPending`).
 */
export const HOME_KEY = 'home';
/** A new session adopts the home recordings only when it was created within this long after the latest one. */
const ADOPT_WINDOW_MS = 30 * 60_000;
const CONFIG_RETRIES = 8;
const TICK_MS = 140;
/** The meter follows the voice up at once and falls back at this rate per update. */
const LEVEL_DECAY = 0.75;
const LEVEL_THROTTLE_MS = 60;

export function createState(context: Context) {
  // Transient, shared across hot reloads. The TUI does not receive plugin options: the server passes them over RPC.
  const [ui, setUi] = context.storage.memory('opencode-stt', {
    initial: {
      options: parseOptions(undefined) as Options,
      phase: 'idle' as Phase,
      startedAt: 0,
      /** Meter value while recording, 0..1. */
      level: 0,
      frame: 0,
      sidebars: 0,
      /** Label of the model (and engine) being installed; empty when nothing is. */
      busy: '',
      /** The speech engine of the recording in progress has loaded its model. */
      ready: false,
      /** What the server last said per root session (and `home`). */
      states: {} as Record<string, ServerState>,
    },
  });
  // Durable, this terminal UI only: the desktop app has its own version of these.
  const [local, updateLocal] = context.storage.store('local', { initial: { footerIcon: true } });

  const rpc = () => context.client.rpc(Stt);
  const location = () => context.location ?? context.data.location.default();

  const currentSession = (): string | undefined => {
    const route = context.ui.router.current();
    return route?.type === 'session' ? route.sessionID : undefined;
  };
  /** Like `currentSession`, but the home screen counts too: it has the stand-in session `HOME_KEY`. */
  const viewSession = (): string | undefined => {
    const route = context.ui.router.current();
    if (route?.type === 'session') return route.sessionID;
    return route?.type === 'home' ? HOME_KEY : undefined;
  };
  const rootOf = (sessionID: string): string => {
    if (sessionID === HOME_KEY) return HOME_KEY;
    try {
      return context.data.session.root(sessionID) || sessionID;
    } catch {
      return sessionID;
    }
  };

  // ---------------------------------------------------------------- what the server says

  const states = (): Record<string, ServerState> => ui.states ?? {};
  /** The state of the session in view, else any: the settings are the same in all of them. */
  const anyState = (): ServerState | undefined => {
    const view = viewSession();
    return (view ? states()[rootOf(view)] : undefined) ?? Object.values(states())[0];
  };

  const refresh = async (sessionID: string | undefined): Promise<void> => {
    const id = sessionID ? rootOf(sessionID) : HOME_KEY;
    try {
      const reply = await rpc().state({ sessionID: id });
      if (!isServerState(reply)) return;
      setUi((draft) => {
        (draft.states ??= {})[id] = reply;
        draft.busy = reply.busy;
        // Whoever records sets "recording" (this window, when it is the one capturing); the rest follows the server.
        if (draft.phase !== 'recording' && reply.phase !== 'recording') draft.phase = reply.phase;
      });
    } catch (error) {
      // The server registers its RPC a moment after the TUI starts; the next event retries.
      if (!isRpcUnavailable(error)) logError('tui state', error);
    }
  };
  const refreshAll = () => {
    const ids = new Set([...Object.keys(states()), rootOf(viewSession() ?? HOME_KEY)]);
    for (const id of ids) void refresh(id === HOME_KEY ? undefined : id);
  };

  const settings = (): Settings => ({
    ...defaults(ui.options),
    ...(anyState()?.settings ?? {}),
    footerIcon: local.footerIcon !== false,
  });
  const save = (key: keyof Settings, value: Settings[keyof Settings]) => {
    if (key === 'footerIcon') return void updateLocal((draft) => void (draft.footerIcon = value as boolean));
    // Show it at once; the server's `changed` event brings the real state.
    setUi((draft) => {
      for (const state of Object.values(draft.states ?? {})) Object.assign(state.settings, { [key]: value });
    });
    rpc()
      .setSetting({ key, value })
      .then(() => refresh(viewSession()))
      .catch((error: unknown) => logError('tui setSetting', error));
  };
  /** Forgets every change: settings follow the plugin options (or the built-in defaults) again. */
  const resetSettings = () => {
    void updateLocal((draft) => void (draft.footerIcon = true));
    rpc()
      .resetSettings({})
      .then(() => refresh(viewSession()))
      .catch((error: unknown) => logError('tui resetSettings', error));
  };
  const changedSettings = (): string[] => [
    ...(anyState()?.changed ?? []).filter((key) => key !== 'footerIcon'),
    ...(local.footerIcon === false ? ['footerIcon'] : []),
  ];
  const models = () => anyState()?.models ?? [];
  /** The speech model in use on the server: the setting, or the default for its machine. */
  const speechModel = (): string => anyState()?.speechModel ?? settings().speechModel;

  /** Toasts are for what you just asked for (a download, a click that could not be done), never for background work. */
  const toast = (message: string, variant: Variant = 'info') =>
    context.ui.toast.show({ title: 'Voice', message, variant, duration: 3000 });
  const setPhase = (phase: Phase) =>
    setUi((draft) => {
      draft.phase = phase;
      draft.level = 0;
      if (phase === 'recording') draft.startedAt = Date.now();
    });

  /**
   * Milliseconds since the recording started. `Date.now()` is not reactive, so this also reads the frame the ticker
   * advances: anything showing it re-renders on every tick.
   */
  const elapsed = (): number => (ui.frame >= 0 ? Date.now() - ui.startedAt : 0);

  // ---------------------------------------------------------------- meter

  let lastLevelAt = 0;
  const pushLevel = (raw: number) => {
    const now = Date.now();
    if (now - lastLevelAt < LEVEL_THROTTLE_MS) return;
    lastLevelAt = now;
    setUi((draft) => void (draft.level = Math.max(raw, draft.level * LEVEL_DECAY)));
  };

  // ---------------------------------------------------------------- cost and recordings

  const costFor = (sessionID: string | undefined): CostTotal | undefined =>
    sessionID ? states()[rootOf(sessionID)]?.cost : undefined;
  /** Newest first. Subagent sessions share their parent's list. */
  const recordingsFor = (sessionID: string | undefined): readonly Recording[] =>
    sessionID ? (states()[rootOf(sessionID)]?.recordings ?? []) : [];
  const removeRecording = (sessionID: string, id: string) =>
    void rpc()
      .removeRecording({ sessionID: rootOf(sessionID), id })
      .catch((error: unknown) => logError('tui removeRecording', error));
  const markInserted = (sessionID: string, id: string) =>
    void rpc()
      .markInserted({ sessionID: rootOf(sessionID), id })
      .catch((error: unknown) => logError('tui markInserted', error));
  /** A failure found on this side (no sox, the microphone died) becomes a recording like any other. */
  const fail = (sessionID: string, at: number, durationMs: number, label: string, detail: string) =>
    void rpc()
      .fail({ sessionID: rootOf(sessionID), at, durationMs, label, detail })
      .catch((error: unknown) => logError('tui fail', error));

  // ---------------------------------------------------------------- home recordings

  let adopting = false;
  /**
   * The first message of a chat can be dictated on the home screen. Once a new session shows up in the route, the
   * recordings and cost made there move to it. A session that is older than the recordings is left alone.
   */
  const adoptPending = () => {
    const sessionID = currentSession();
    const pending = states()[HOME_KEY]?.recordings;
    if (adopting || !sessionID || !pending?.length) return;
    const info = context.data.session.get(sessionID);
    if (!info || info.parentID) return;
    const oldest = pending[pending.length - 1].at;
    const newest = pending[0].at;
    if (info.time.created < oldest - 1000 || info.time.created - newest > ADOPT_WINDOW_MS) return;
    adopting = true;
    rpc()
      .adopt({ from: HOME_KEY, to: rootOf(sessionID) })
      .then(() => {
        setUi((draft) => void delete draft.states?.[HOME_KEY]);
        refreshAll();
      })
      .catch((error: unknown) => logError('tui adopt', error))
      .finally(() => void (adopting = false));
  };

  // ---------------------------------------------------------------- config and events

  /** The server registers its RPC a moment after the TUI starts, so ask a few times. */
  const loadConfig = async () => {
    for (let attempt = 0; attempt < CONFIG_RETRIES; attempt++) {
      try {
        const reply = await rpc().config({}, { location: location() });
        setUi((draft) => void (draft.options = parseOptions(isRecord(reply) ? reply : undefined)));
        refreshAll();
        return;
      } catch (error) {
        if (!isRpcUnavailable(error)) return logError('tui config', error);
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      }
    }
  };

  const unsubscribers: (() => void)[] = [];
  /** RPC events arrive as `{ type, data, … }`; handlers get `data`. */
  const listen = (event: 'status' | 'text' | 'changed', handler: (data: unknown) => void) => {
    try {
      unsubscribers.push(rpc().events.on(event, (envelope) => handler(envelope.data)));
    } catch (error) {
      logError(`tui events.on ${event}`, error);
    }
  };
  listen('changed', () => refreshAll());
  listen('status', (data) => {
    const event = statusEvent(data);
    setUi((draft) => {
      draft.busy = event.busy;
      draft.ready = event.ready;
      // The recording phase is set by whoever records; the rest follows the server.
      if (event.phase !== 'recording') draft.phase = event.phase;
    });
  });

  let lastView: string | undefined;
  const ticker = setInterval(() => {
    if (ui.phase !== 'idle') setUi((draft) => void (draft.frame = (draft.frame + 1) % 600));
    const view = viewSession();
    if (view !== lastView) {
      lastView = view;
      void refresh(view === HOME_KEY ? undefined : view);
    }
    adoptPending();
  }, TICK_MS);

  return {
    context,
    ui,
    setUi,
    settings,
    save,
    resetSettings,
    changedSettings,
    models,
    speechModel,
    rpc,
    location,
    refresh,
    listen,
    currentSession,
    viewSession,
    rootOf,
    toast,
    setPhase,
    elapsed,
    pushLevel,
    costFor,
    recordingsFor,
    removeRecording,
    markInserted,
    fail,
    loadConfig,
    stop: () => {
      clearInterval(ticker);
      for (const off of unsubscribers) off?.();
    },
  };
}

export type State = ReturnType<typeof createState>;
