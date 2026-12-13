import { Command, ComposerPill, MenuItem, Panel, type PanelTab, Slot } from '@opencode/plugin/gui';
import { createEffect, Show, on as track } from 'solid-js';
import { parseOptions } from '../shared/options.ts';
import { createActions } from './actions.ts';
import { HomeDictate } from './components/HomeDictate.tsx';
import { SessionGear } from './components/SessionGear.tsx';
import { SettingsDialog } from './components/SettingsDialog.tsx';
import { VoicePanel } from './components/VoicePanel.tsx';
import type { Ctx } from './declarations.ts';
import { installLeader } from './leader.ts';
import { createRecording } from './recording.ts';
import { createState, type Session } from './state.ts';
import type { App } from './types.ts';

/** Builds the state and registers the panel, the header button, the pill, the Home button, the commands and the keys. */
export function setupApp(ctx: Ctx) {
  const state = createState(ctx);
  const recording = createRecording(state);
  const actions = createActions(state);
  const { store, key, refresh, live } = state;

  const openSettings = (session: Session) => {
    void refresh(session);
    ctx.dialogs.open((dialog) => <SettingsDialog app={app} session={session} close={dialog.close} />);
  };
  const app: App = { state, recording, actions, openSettings };

  // ------------------------------------------------------------- side panel

  const tab: PanelTab = {
    id: 'voice',
    get title() {
      return 'Voice';
    },
    closable: 'compact',
    fallback: true,
  };
  ctx.add(Panel, {
    id: 'voice',
    region: 'side',
    list: (input) => (input.open.includes('voice') ? [tab] : []),
    render: (props) => <VoicePanel app={app} session={props.session} />,
  });
  ctx.add(MenuItem, (): MenuItem => {
    const session = ctx.sessions.current();
    return {
      menu: 'session.panel',
      id: 'voice',
      title: 'Voice',
      icon: ctx.icons.mic,
      opened: !!session && ctx.layout.state(`${ctx.id}:voice`, session) !== 'closed',
      run: () => {
        if (session) ctx.layout.open(`${ctx.id}:voice`, session);
      },
    };
  });

  // ------------------------------------------------------------- entry points

  // Header: opens the Voice tab in the side region.
  ctx.add(Slot, {
    at: 'session.header',
    order: -7,
    render: (input) => {
      createEffect(
        track(
          () => input.session.id,
          () => void refresh(input.session),
        ),
      );
      // With the Dictate button shown, its hover gear reaches the settings: the header icon is only for when it is hidden.
      return (
        <Show when={ctx.stores.prefs.value.hideIdle}>
          <ctx.ui.Tooltip value="Voice">
            <ctx.ui.IconButton
              icon={ctx.icons.mic}
              label="Voice"
              variant="ghost"
              pressed={ctx.layout.state(`${ctx.id}:voice`, input.session) !== 'closed'}
              onClick={() => ctx.layout.open(`${ctx.id}:voice`, input.session)}
            />
          </ctx.ui.Tooltip>
        </Show>
      );
    },
  });

  // Above the prompt: start, then the animation and a clock; the stop button appears on hover.
  ctx.add(ComposerPill, {
    id: 'voice',
    show: (input) => {
      const current = store.states[key(input.session)] ?? live();
      const phase = current?.phase ?? 'idle';
      if (current?.busy) return { icon: ctx.icons.mic, label: `Installing ${current.busy}…`, title: 'Voice' };
      if (phase === 'idle' && ctx.stores.prefs.value.hideIdle) return undefined;
      if (phase === 'idle')
        return {
          icon: ctx.icons.mic,
          label: 'Dictate',
          title: 'Start dictating',
          run: () => void recording.start(input.session),
        };
      if (phase === 'recording' && !(store.mine && current?.takeId === store.mine)) {
        return { icon: ctx.icons.mic, label: 'recording elsewhere', title: 'Another window is recording' };
      }
      if (phase === 'recording') {
        // While the model loads the clock rests at 0:00 behind an orange spinner; the animation takes over at `ready`.
        const seconds = current?.ready ? Math.max(0, Math.round((store.now - store.startedAt) / 1000)) : 0;
        return {
          icon: current?.ready ? ctx.icons.recording : ctx.icons.spinner,
          tone: current?.ready ? 'danger' : undefined,
          label: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`,
          title: 'Stop recording',
          run: () => void recording.stop(),
        };
      }
      return { icon: ctx.icons.spinner, label: phase === 'reviewing' ? 'reviewing…' : 'finishing…', title: 'Voice' };
    },
  });

  // The Home button and the gear beside the pill live in one slot at the bottom of the window.
  ctx.add(Slot, {
    at: 'window.bottom',
    render: () => (
      <div style={{ height: '0', overflow: 'visible' }}>
        <HomeDictate app={app} />
        <SessionGear app={app} />
      </div>
    ),
  });

  const toggleRecording = () =>
    void (recording.recording() ? recording.stop() : recording.start(ctx.sessions.current()));
  ctx.add(Command, () => ({
    id: 'record',
    title: 'Start or stop dictation',
    group: 'Voice',
    slash: { name: 'voice' },
    run: toggleRecording,
  }));
  ctx.add(Command, () => ({
    id: 'settings',
    title: 'Voice settings',
    group: 'Voice',
    run: () => openSettings(ctx.sessions.current()),
  }));

  // The TUI's keys: `recordKeybind` (ctrl+r) starts and stops, `submitKeybind` (<leader>r) stops, `keybind` (<leader>v)
  // opens the Voice tab. `leader` (plugin option) is the leader chord; default ctrl+o.
  const keys = parseOptions(ctx.options as Record<string, unknown>);
  const offKeys = installLeader(ctx.options.leader as string | undefined, [
    { bind: keys.recordKeybind, run: toggleRecording },
    { bind: keys.submitKeybind, run: () => void (recording.recording() ? recording.stop() : undefined) },
    {
      bind: keys.keybind,
      run: () => {
        const session = ctx.sessions.current();
        if (session) ctx.layout.open(`${ctx.id}:voice`, session);
      },
    },
  ]);

  return () => {
    state.dispose();
    offKeys();
    void recording.cancel();
  };
}
