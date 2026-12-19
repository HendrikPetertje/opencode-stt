/**
 * Record -> server -> prompt, live. sox's samples are pushed to the server, which runs the speech engine and the
 * review and remembers every outcome (the sidebar and the modal show its recordings); this file owns only what has to
 * happen on this machine: the microphone and the prompt. The text the server reports while you speak is written into
 * the prompt. One recording at a time.
 */

import { finishReply, installReply, type StartReply, startReply, textEvent } from '../shared/dictation.ts';
import { REASON } from '../shared/recording.ts';
import { detectBackend, missingTool } from '../utils/devices.ts';
import { logError } from '../utils/log.ts';
import { Recorder } from '../utils/recorder.ts';
import { type Insertion, insertIntoComposer } from './composer.ts';
import { HOME_KEY, type State } from './state.ts';

type Delivery = 'prompt' | 'send';

/** Everything about the recording in progress on this side. */
interface Take {
  id: string;
  sessionID: string;
  at: number;
  bytes: number;
  /** Audio blocks go to the server one after the other, so they arrive in order. */
  sending: Promise<unknown>;
  /** What the prompt holds, while we are still allowed to rewrite it. */
  insertion?: Insertion;
  /** The prompt was edited (or the text could not be placed): stop rewriting it. */
  detached: boolean;
  /** The last text the server reported. */
  text: string;
  cancelled: boolean;
}

export function createPipeline(state: State) {
  const { context, ui, settings, toast, setPhase } = state;
  const backend = detectBackend();
  const recorder = new Recorder();
  let take: Take | undefined;

  // ---------------------------------------------------------------- the prompt

  /** Writes the text into the prompt: inserted on the first call, rewritten after. Gives up when you edit the prompt. */
  const show = (current: Take, text: string) => {
    if (current.detached || !text.trim()) return;
    if (current.insertion) {
      if (!current.insertion.replace(text)) current.detached = true;
      return;
    }
    // Only into the prompt you are looking at; nothing focused yet is retried with the next words.
    if (state.viewSession() !== current.sessionID) return;
    current.insertion = insertIntoComposer(context.renderer, text);
  };

  state.listen('text', (payload) => {
    const data = textEvent(payload);
    const current = take;
    if (!current || current.cancelled || data.takeId !== current.id) return;
    // The server ended the take (the engine failed, or it stopped hearing from us): stop recording here too.
    if (data.failed || data.aborted) return cancel();
    current.text = data.text;
    show(current, current.text);
  });

  // ---------------------------------------------------------------- start

  const start = async () => {
    const sessionID = state.viewSession();
    if (!sessionID) return toast('Open a session or the home screen before using voice input', 'warning');
    const now = Date.now();
    const missing = missingTool();
    if (missing) return state.fail(sessionID, now, 0, missing.label, missing.detail);

    setPhase('recording');
    let reply: StartReply;
    try {
      reply = startReply(await state.rpc().start({ sessionID: state.rootOf(sessionID) }));
    } catch (error) {
      logError('tui start', error);
      setPhase('idle');
      return toast(`Couldn't start: ${(error as Error)?.message ?? error}`, 'error');
    }
    if (!reply.ok || !reply.takeId) {
      // Otherwise the server already recorded why (no model, not installed, …) as a failed recording.
      setPhase('idle');
      if (reply.busy) toast(String(reply.error), 'warning');
      return;
    }
    const current: Take = {
      id: reply.takeId,
      sessionID,
      at: now,
      bytes: 0,
      sending: Promise.resolve(),
      detached: false,
      text: '',
      cancelled: false,
    };
    take = current;
    recorder.start({
      backend,
      mic: settings().mic || undefined,
      onAudio: (pcm) => {
        current.bytes += pcm.length;
        const block = Buffer.from(pcm).toString('base64');
        current.sending = current.sending.then(() =>
          state
            .rpc()
            .audio({ takeId: current.id, pcm: block })
            .catch(() => {}),
        );
      },
      onLevel: state.pushLevel,
      onFailure: (message) => {
        if (take !== current || ui.phase !== 'recording') return;
        take = undefined;
        current.cancelled = true;
        current.insertion?.remove();
        void state
          .rpc()
          .cancel({ takeId: current.id })
          .catch(() => {});
        setPhase('idle');
        state.fail(sessionID, now, Date.now() - now, REASON.mic, message);
      },
    });
  };

  // ---------------------------------------------------------------- stop

  /** `send`: the text straight to the session. `prompt`: it stays in the prompt. */
  const deliver = async (current: Take, text: string, how: Delivery): Promise<boolean> => {
    if (how === 'send' && current.sessionID !== HOME_KEY) {
      // The prompt can hold text typed before dictating: submit the prompt itself so that text goes along.
      if (current.insertion && !current.detached && current.insertion.replace(text)) {
        context.keymap.dispatch('prompt.submit');
        return true;
      }
      if (!current.detached) current.insertion?.remove();
      await context.client.session.prompt({ sessionID: current.sessionID, text });
      return true;
    }
    if (current.insertion && !current.detached) return current.insertion.replace(text);
    // Nothing was placed while you spoke (a very short take, or nothing was focused): try once now.
    if (!current.insertion && state.viewSession() === current.sessionID)
      return insertIntoComposer(context.renderer, text) !== undefined;
    return false;
  };

  const finish = async (how: Delivery) => {
    const current = take;
    if (!current) return setPhase('idle');
    take = undefined;
    setPhase('transcribing');
    try {
      // sox flushes its last samples before this resolves, so everything recorded was handed on.
      await recorder.stop();
      await current.sending;
      const reply = finishReply(await state.rpc().finish({ takeId: current.id }));
      if (!reply.ok || !reply.text) {
        current.insertion?.remove();
        return;
      }
      const inserted = await deliver(current, reply.text, how);
      if (inserted && reply.recording?.id) state.markInserted(current.sessionID, reply.recording.id);
    } catch (error) {
      logError('tui pipeline', error);
      state.fail(current.sessionID, current.at, Date.now() - current.at, REASON.error, (error as Error).message);
    } finally {
      current.cancelled = true;
      setPhase('idle');
    }
  };

  // ---------------------------------------------------------------- install

  /** Installs what a model needs, on the server, in order: its engine's environment, then the model files. */
  const install = async (id: string) => {
    const model = state.models().find((item) => item.id === id);
    if (!model || ui.busy) return;
    toast(`Installing ${model.label} (${model.size})…`);
    try {
      const reply = installReply(await state.rpc().install({ id }));
      if (!reply.ok) return toast(reply.error ?? 'Install failed', 'error');
      toast(`${model.label} is ready and selected`, 'success');
    } catch (error) {
      toast(`Install failed: ${(error as Error)?.message ?? error}`, 'error');
    }
    void state.refresh(state.viewSession());
  };

  /** Puts a finished recording's text into the prompt, on request (a click or a key). */
  const insertRecording = (sessionID: string, id: string): boolean => {
    const recording = state.recordingsFor(sessionID).find((item) => item.id === id);
    if (!recording?.ok || !recording.text) return false;
    const insertion =
      state.viewSession() === sessionID ? insertIntoComposer(context.renderer, recording.text) : undefined;
    if (!insertion) {
      toast('Put the cursor in the prompt first, then try again', 'warning');
      return false;
    }
    state.markInserted(sessionID, id);
    return true;
  };

  function cancel() {
    const current = take;
    if (ui.phase !== 'recording' || !current) return;
    take = undefined;
    current.cancelled = true;
    recorder.cancel();
    void state
      .rpc()
      .cancel({ takeId: current.id })
      .catch(() => {});
    current.insertion?.remove();
    setPhase('idle');
  }

  return {
    /** The record key: starts a recording, or stops it and leaves the text in the prompt. */
    record: () => {
      if (ui.phase === 'recording') return void finish('prompt');
      if (ui.phase === 'idle') void start();
    },
    /** Stops the recording and sends the transcript without editing. */
    submit: () => {
      if (ui.phase === 'recording') void finish('send');
    },
    cancel,
    install,
    insertRecording,
    dispose: () => {
      const current = take;
      if (current) {
        current.cancelled = true;
        void state
          .rpc()
          .cancel({ takeId: current.id })
          .catch(() => {});
      }
      recorder.cancel();
    },
  };
}

export type Pipeline = ReturnType<typeof createPipeline>;
