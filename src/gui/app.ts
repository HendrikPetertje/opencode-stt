import ui from '@opencode/ui';
import { clock as formatClock } from '../shared/format.ts';
import { parseOptions } from '../shared/options.ts';
import { createPanel, PANEL_ID } from './panel.ts';
import { createRecording } from './recording.ts';
import { createSettings, SETTINGS_ID } from './settings.ts';
import { createState } from './state.ts';

/** The desktop's own default record key (the terminal's `ctrl+r` clashes with the app's own shortcuts there). */
const DESKTOP_RECORD_KEY = 'mod+r';

/** Registers the Voice tab, the settings dialog, the pill above the prompt, the header and start-screen buttons and the commands. */
export function setupApp(ctx: WindowContext) {
  const app = createState(ctx);
  const Layout = ctx.GetService('Layout');
  const Sessions = ctx.GetService('Sessions');
  const recording = createRecording(app);
  const settings = createSettings(app);
  const panel = createPanel(app, settings.open);
  const { clock } = app;

  ctx.AddDialog({ id: SETTINGS_ID, size: 'large', render: settings.render });
  ctx.AddPanel({
    id: PANEL_ID,
    title: 'Voice',
    description: 'Dictation recordings of this session',
    icon: 'mic',
    fallback: true,
    render: panel.render,
  });

  /** The clock of the take this window records: 0:00 while the model loads, then the time since it was ready. */
  const seconds = (ready: boolean) => (ready ? Math.max(0, Math.round((clock.now - clock.startedAt) / 1000)) : 0);
  const clockText = (ready: boolean) => formatClock(seconds(ready) * 1000);

  // Above the prompt: start, then the animation and a clock; clicking it while recording stops.
  ctx.AddComposerPill({
    id: 'voice',
    show: (props) => {
      app.version();
      const session = { id: props.sessionId, directory: props.directory };
      app.ensure(session);
      const current = app.state(session) ?? app.live();
      const phase = current?.phase ?? 'idle';
      if (current?.busy) return { icon: 'mic', label: `Installing ${current.busy}…`, title: 'Voice' };
      if (phase === 'idle' && app.prefs().hideIdle) return undefined;
      if (phase === 'idle') {
        return { icon: 'mic', label: 'Dictate', title: 'Start dictating' };
      }
      if (phase === 'recording' && !recording.recording()) {
        return { icon: 'mic', label: 'recording elsewhere', title: 'Another window is recording' };
      }
      if (phase === 'recording') {
        return {
          icon: current?.ready ? 'recording' : 'spinner',
          tone: current?.ready ? 'danger' : undefined,
          label: clockText(!!current?.ready),
          title: 'Stop recording',
        };
      }
      return { icon: 'spinner', label: phase === 'reviewing' ? 'reviewing…' : 'finishing…', title: 'Voice' };
    },
    // The click: start, or stop while this window records. (`run` belongs to the pill, not to what `show` returns.)
    run: (props) => {
      if (recording.recording()) return void recording.stop();
      const phase = (app.state({ id: props.sessionId }) ?? app.live())?.phase ?? 'idle';
      if (phase === 'idle') void recording.start({ id: props.sessionId, directory: props.directory });
    },
  });

  // In a session: next to the context and details buttons in the header. It opens the Voice tab.
  ctx.AddSlot({
    id: 'header',
    at: 'session.header',
    order: -7,
    render: (view, props) => {
      const session = { id: props.sessionId ?? '', directory: props.directory };
      app.ensure(session);
      return view.Memo('header', `${app.version()}:${props.sessionId}`, () =>
        ui.iconButton({
          icon: 'mic',
          label: 'Voice',
          help: 'Voice',
          variant: 'ghost',
          onPress: () => Layout.OpenPanel(PANEL_ID, { sessionId: props.sessionId }),
        }),
      );
    },
  });

  // On the start screen, where there is no session: a Dictate button and the settings.
  // The `iconOnly` option: the start screen's top bar shows only the icons (the text moves into the tooltip).
  const iconOnly = ctx.options.iconOnly === true;
  ctx.AddSlot({
    id: 'home',
    at: 'titlebar.end',
    render: (view, props) => {
      if (props.sessionId || Sessions.Routed()) return null;
      app.ensure(undefined);
      return view.Memo('home', `${app.version()}:${recording.recording()}`, () => {
        const current = app.state(undefined) ?? app.live();
        const phase = current?.phase ?? 'idle';
        const mine = recording.recording();
        const label = current?.busy
          ? `Installing ${current.busy}…`
          : phase === 'idle'
            ? 'Dictate'
            : phase === 'recording'
              ? mine
                ? clockText(!!current?.ready)
                : 'recording elsewhere'
              : phase === 'reviewing'
                ? 'reviewing…'
                : 'finishing…';
        const common = {
          key: 'stt-home',
          icon: phase === 'recording' && mine && current?.ready ? 'recording' : phase === 'idle' ? 'mic' : 'spinner',
          size: 'small',
          variant: 'ghost',
          disabled: phase !== 'idle' && !(phase === 'recording' && mine),
          help: phase === 'recording' && mine ? 'Stop recording' : 'Start dictating',
          onPress: () => void (recording.recording() ? recording.stop() : recording.start(undefined)),
        } as const;
        return ui.row({ gap: 0, align: 'center' }, [
          iconOnly
            ? ui.iconButton({
                ...common,
                label: 'Dictate',
                help: phase === 'idle' ? common.help : `${label} · ${common.help}`,
              })
            : ui.button({ ...common, text: label }),
          ui.iconButton({
            key: 'stt-home-settings',
            icon: 'settings-gear',
            label: 'Voice settings',
            help: 'Voice settings',
            variant: 'ghost',
            onPress: settings.open,
          }),
        ]);
      });
    },
  });

  // A chat that wasn't there when a start-screen recording ended takes the recording over.
  Sessions.RoutedChanged.Connect((session) => {
    if (!session || !recording.adoptable(session.id)) return;
    void app
      .rpc('adopt', { from: 'home', to: session.id })
      .then(() => app.refresh({ id: session.id, directory: session.directory }))
      .catch(() => {});
  });

  const toggleRecording = () => void (recording.recording() ? recording.stop() : recording.start(app.routed()));

  // Key chords from the options; the TUI's `<leader>` forms have no desktop equivalent.
  const options = ctx.options as Record<string, unknown>;
  const keys = parseOptions(options);
  const chord = (value: string | undefined) =>
    value && !value.includes('<leader>') && value !== 'none' ? value : undefined;
  ctx.AddCommand({
    id: 'record',
    title: 'Start or stop dictation',
    group: 'Voice',
    slash: { name: 'voice' },
    bind: chord(typeof options.recordKeybind === 'string' ? keys.recordKeybind : DESKTOP_RECORD_KEY),
    editable: true,
    run: toggleRecording,
  });
  ctx.AddCommand({
    id: 'open',
    title: 'Show voice recordings',
    group: 'Voice',
    bind: chord(keys.keybind),
    run: () => {
      const session = app.routed();
      if (session) Layout.OpenPanel(PANEL_ID, { sessionId: session.id });
    },
  });
  ctx.AddCommand({ id: 'settings', title: 'Voice settings', group: 'Voice', run: settings.open });
}
