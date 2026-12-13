import { createEffect, createSignal, Match, Show, Switch, on as track } from 'solid-js';
import { COLOR, HOME_BUTTON } from '../theme.ts';
import type { App } from '../types.ts';

/**
 * Home screen: no composer and no pill there, so the window draws its own button above the prompt. A gear shows on
 * hover and opens the settings (the Voice tab is not reachable from Home).
 */
export const HomeDictate = (props: { app: App }) => {
  const { state, recording, openSettings } = props.app;
  const { ctx, store, rpc, refresh, live } = state;
  const ui = ctx.ui;
  const [hover, setHover] = createSignal(false);
  const onHome = () => !ctx.sessions.current();
  const current = () => store.states.home ?? live();
  const phase = () => current()?.phase ?? 'idle';
  const mine = () => !!store.mine && current()?.takeId === store.mine;
  const seconds = () => Math.max(0, Math.round((store.now - store.startedAt) / 1000));
  createEffect(track(onHome, (home) => void (home && refresh(undefined))));
  createEffect(
    track(
      () => ctx.sessions.current()?.id,
      (id) => {
        if (!recording.adoptable(id)) return;
        void rpc()
          .adopt({ from: 'home', to: id })
          .then(() => refresh(ctx.sessions.current()))
          .catch(() => {});
      },
    ),
  );
  const kind = () => {
    if (current()?.busy) return 'installing';
    if (phase() === 'idle') return 'idle';
    if (phase() === 'recording' && !mine()) return 'elsewhere';
    return 'active';
  };
  const recordingNow = () => phase() === 'recording';
  const loading = () => !recordingNow() || !current()?.ready;
  const label = () => {
    if (phase() === 'transcribing') return 'finishing…';
    if (phase() === 'reviewing') return 'reviewing…';
    const shown = loading() ? 0 : seconds();
    return `${Math.floor(shown / 60)}:${String(shown % 60).padStart(2, '0')}`;
  };
  // The recording animation and an orange spinner stacked in one box, cross-faded: loading the model, finishing
  // and reviewing show the spinner, a running recording the animation.
  const StateIcon = () => (
    <span style={{ position: 'relative', display: 'inline-flex', width: '16px', height: '16px', 'flex-shrink': 0 }}>
      <style>{'@keyframes stt-spin { to { transform: rotate(360deg); } }'}</style>
      <span
        style={{
          position: 'absolute',
          inset: '0',
          display: 'inline-flex',
          opacity: loading() ? 0 : 1,
          transition: 'opacity 220ms ease',
        }}
      >
        <ui.Icon name={ctx.icons.recording} size="small" />
      </span>
      <svg
        viewBox="0 0 16 16"
        width="16"
        height="16"
        style={{
          position: 'absolute',
          inset: '0',
          opacity: loading() ? 1 : 0,
          transition: 'opacity 220ms ease',
          animation: 'stt-spin 0.8s linear infinite',
        }}
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke={COLOR.warn}
          stroke-width="2"
          stroke-linecap="round"
          stroke-dasharray="24 14"
        />
      </svg>
    </span>
  );
  const main = () => (
    <Switch>
      <Match when={kind() === 'installing'}>
        <ui.Button variant="neutral" size="normal" busy disabled>{`Installing ${current()?.busy}…`}</ui.Button>
      </Match>
      <Match when={kind() === 'idle'}>
        <ui.Tooltip value="Click to dictate, hover for settings">
          <ui.Button
            variant="neutral"
            size="normal"
            icon={ctx.icons.mic}
            onClick={() => void recording.start(undefined)}
          >
            Dictate
          </ui.Button>
        </ui.Tooltip>
      </Match>
      <Match when={kind() === 'elsewhere'}>
        <ui.Button variant="neutral" size="normal" icon={ctx.icons.mic} disabled>
          recording elsewhere
        </ui.Button>
      </Match>
      <Match when={kind() === 'active'}>
        <ui.Tooltip value={recordingNow() ? 'Stop recording' : 'Working on your recording'}>
          <ui.Button
            variant={recordingNow() && !loading() ? 'danger' : 'neutral'}
            size="normal"
            disabled={!recordingNow()}
            onClick={() => void recording.stop()}
          >
            <span style={{ display: 'inline-flex', gap: '8px', 'align-items': 'center' }}>
              <StateIcon />
              {label()}
            </span>
          </ui.Button>
        </ui.Tooltip>
      </Match>
    </Switch>
  );
  return (
    <Show when={onHome()}>
      <div
        style={{
          position: 'fixed',
          left: '0',
          right: '0',
          display: 'flex',
          'justify-content': 'center',
          'pointer-events': 'none',
          ...HOME_BUTTON,
        }}
      >
        <div
          style={{
            position: 'relative',
            isolation: 'isolate',
            display: 'flex',
            'align-items': 'center',
            'pointer-events': 'auto',
          }}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
        >
          {main()}
          <Show when={phase() === 'idle'}>
            {/* Invisible margin around the button and the gear, so the pointer can wander without losing the hover. */}
            <div style={{ position: 'absolute', inset: '-16px -76px -16px -12px', 'z-index': -1 }} />
          </Show>
          {/* Always mounted, so it can fade out when a recording starts (also while the pointer is still over it). */}
          <div
            style={{
              position: 'absolute',
              left: '100%',
              'padding-left': '8px',
              opacity: hover() && phase() === 'idle' ? 1 : 0,
              transform: hover() && phase() === 'idle' ? 'translateX(0)' : 'translateX(-8px)',
              'pointer-events': hover() && phase() === 'idle' ? 'auto' : 'none',
              transition: 'opacity 160ms ease, transform 160ms ease',
            }}
          >
            <ui.Tooltip value="Voice settings">
              <ui.IconButton
                icon="settings-gear"
                label="Voice settings"
                variant="ghost"
                size="normal"
                onClick={() => openSettings(undefined)}
              />
            </ui.Tooltip>
          </div>
        </div>
      </div>
    </Show>
  );
};
