import { createEffect, createSignal, For, Show, on as track } from 'solid-js';
import { clip, clock, costLine, timeOfDay } from '../../shared/format.ts';
import type { Recording } from '../../shared/recording.ts';
import { joinPrompt } from '../../shared/text.ts';
import type { Session } from '../state.ts';
import { COLOR, SELECTED } from '../theme.ts';
import type { App } from '../types.ts';

/** The Voice tab in the side region: the recordings of the session, each openable, and a settings button. */
export const VoicePanel = (props: { app: App; session: Session }) => {
  const { state, openSettings } = props.app;
  const { ctx, store, key, rpc, refresh, toast } = state;
  const ui = ctx.ui;
  createEffect(
    track(
      () => props.session?.id,
      () => void refresh(props.session),
    ),
  );
  const current = () => store.states[key(props.session)];
  const [open, setOpen] = createSignal<string | undefined>();
  const rows = () => current()?.recordings ?? [];
  const insert = (item: Recording) => {
    const composer = ctx.screen.current()?.composer;
    if (!composer || !item.text) return toast('Open a session first', 'error');
    composer.insert(joinPrompt(composer.text(), item.text));
    composer.focus();
    void rpc().markInserted({ sessionID: props.session?.id, id: item.id });
  };
  return (
    <div style={{ display: 'flex', 'flex-direction': 'column', height: '100%', 'min-height': '0' }}>
      <div style={{ display: 'flex', gap: '8px', 'align-items': 'center', padding: '8px 12px', 'flex-shrink': 0 }}>
        <ui.Icon name={ctx.icons.mic} size="small" />
        <b>Voice</b>
        <span style={{ color: COLOR.muted, 'margin-left': 'auto' }}>{costLine(current()?.cost)}</span>
      </div>
      <div style={{ flex: 1, 'min-height': '0', 'overflow-y': 'auto', padding: '0 12px' }}>
        <For each={rows()}>
          {(item) => (
            <div style={{ padding: '2px 0' }}>
              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                  cursor: 'pointer',
                  padding: '3px 4px',
                  background: open() === item.id ? SELECTED : 'none',
                }}
                onClick={() => setOpen(open() === item.id ? undefined : item.id)}
              >
                <span style={{ color: item.ok ? COLOR.ok : COLOR.bad, 'flex-shrink': 0 }}>{item.ok ? '✓' : '✗'}</span>
                <span style={{ color: COLOR.muted, 'flex-shrink': 0 }}>{timeOfDay(item.at)}</span>
                <span style={{ 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis' }}>
                  {item.ok ? clip(item.text ?? '', 80) : item.label}
                </span>
                <span style={{ color: COLOR.muted, 'margin-left': 'auto', 'flex-shrink': 0 }}>
                  {clock(item.durationMs)}
                </span>
              </div>
              <Show when={open() === item.id}>
                <div style={{ padding: '6px 4px 10px 22px', display: 'flex', 'flex-direction': 'column', gap: '8px' }}>
                  <div style={{ 'white-space': 'pre-wrap', 'word-break': 'break-word' }}>
                    {item.ok ? item.text : item.detail}
                  </div>
                  <Show when={item.raw}>
                    <div
                      style={{ color: COLOR.muted, 'white-space': 'pre-wrap', 'word-break': 'break-word' }}
                    >{`speech model: ${item.raw}`}</div>
                  </Show>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <Show when={item.ok}>
                      <ui.Button variant="neutral" size="small" onClick={() => insert(item)}>
                        insert
                      </ui.Button>
                      <ui.Button variant="ghost" size="small" onClick={() => void ctx.system.copy(item.text ?? '')}>
                        copy
                      </ui.Button>
                    </Show>
                    <ui.Button
                      variant="ghost"
                      size="small"
                      onClick={() => void rpc().removeRecording({ sessionID: props.session?.id, id: item.id })}
                    >
                      delete
                    </ui.Button>
                  </div>
                </div>
              </Show>
            </div>
          )}
        </For>
        <Show when={rows().length === 0}>
          <div style={{ color: COLOR.muted }}>No recordings in this session yet.</div>
        </Show>
      </div>
      <div
        style={{
          padding: '8px 12px',
          'border-top': '1px solid var(--border-weak-base, rgba(128,128,128,.25))',
          'flex-shrink': 0,
          display: 'flex',
          'justify-content': 'flex-end',
        }}
      >
        <ui.Button variant="ghost" size="small" icon="settings-gear" onClick={() => openSettings(props.session)}>
          settings
        </ui.Button>
      </div>
    </div>
  );
};
