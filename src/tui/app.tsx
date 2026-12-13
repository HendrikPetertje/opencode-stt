import type { JSX } from '@opentui/solid';
import type { Actions } from './actions.ts';
import { registerCommands } from './commands.ts';
import { showModal } from './components/modal.tsx';
import { FooterIcon, RecordingStatus, Sidebar } from './components/widgets.tsx';
import { createPickers } from './pickers.ts';
import { createPipeline } from './pipeline.ts';
import { type Context, createState } from './state.ts';

/** Builds the state, the pipeline and the pickers, registers the sidebar, the footer slots and the keys. Returns the cleanup. */
export function setupApp(context: Context) {
  const state = createState(context);
  void state.loadConfig();
  const pipeline = createPipeline(state);
  const pickers = createPickers(state, pipeline.install);
  const actions: Actions = {
    open: (sessionID, recordID) => showModal(state, pickers, actions, sessionID, { recordID }),
    insert: pipeline.insertRecording,
    record: pipeline.record,
  };

  const stopSidebar = context.ui.slot({
    append: 'sidebar.content',
    render: (input) => <Sidebar state={state} actions={actions} sessionID={input.sessionID} />,
  });
  // The slot's default content is the folder and branch, or `esc interrupt` while the agent works. Claims sit next to
  // it in the footer row: prepend puts the recording at the far left without hiding either; append puts the idle
  // icon after the other items. Both also render in a new chat, which has no sidebar yet.
  const inPrompt = (render: (sessionID: string | undefined) => JSX.Element) => () => {
    const route = context.ui.router.current();
    if (route?.type === 'session') return render(route.sessionID);
    return route?.type === 'home' ? render(undefined) : null;
  };
  const stopRecording = context.ui.slot({
    prepend: 'prompt.footer.status',
    render: inPrompt((sessionID) => <RecordingStatus state={state} actions={actions} sessionID={sessionID} />),
  });
  // Far left, like the recording status (they never show together): just an icon, since the footer is tight.
  const stopFooter = context.ui.slot({
    prepend: 'prompt.footer.status',
    render: inPrompt((sessionID) => <FooterIcon state={state} actions={actions} sessionID={sessionID} />),
  });
  registerCommands(state, pipeline, (sessionID) => actions.open(sessionID));

  return () => {
    state.stop();
    pipeline.dispose();
    stopSidebar?.();
    stopFooter?.();
    stopRecording?.();
  };
}
