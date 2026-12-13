import { finishReply, startReply, statusEvent, textEvent } from '../shared/dictation.ts';
import { joinPrompt } from '../shared/text.ts';
import { field } from '../shared/values.ts';
import { type Capture, openMicrophone, toBase64 } from './capture.ts';
import { playStart, playStop } from './sounds.ts';
import { errorText, type Session, type State } from './state.ts';

/** The recording in progress in this window. */
interface Take {
  takeId: string;
  session: Session;
  /** The prompt's text when the take began: the dictated text goes behind it. */
  base: string;
  lastWritten: string | undefined;
  /** The prompt was edited since we last wrote it: leave it alone from here on. */
  detached: boolean;
  /** Audio blocks go to the server one after the other, so they arrive in order. */
  sending: Promise<unknown>;
  capture?: Capture;
}

/**
 * Record -> server -> prompt. The window captures the microphone and pushes it to the server, which runs the speech
 * engine and the review; this owns only what happens in this window: the microphone and the prompt.
 */
export function createRecording(state: State) {
  const { ctx, update, rpc, toast, listen, chimeOn } = state;
  let take: Take | undefined;
  /** Sessions that existed when a Home recording ended; a chat that is not among them adopts the recording. */
  let homeSeen: Set<string> | undefined;
  const composerOf = () => ctx.screen.current()?.composer;

  const onText = (payload: unknown) => {
    const data = textEvent(payload);
    if (take && data.takeId === take.takeId && (data.failed || data.aborted)) return void cancel();
    if (!take || data.takeId !== take.takeId || take.detached) return;
    const composer = composerOf();
    if (!composer) return;
    // The prompt was edited since we last wrote it: leave it alone from here on.
    if (take.lastWritten !== undefined && composer.text() !== take.lastWritten) {
      take.detached = true;
      return;
    }
    const next = `${take.base}${joinPrompt(take.base, data.text)}`;
    if (!data.text.trim()) return;
    composer.setText(next);
    take.lastWritten = next;
  };

  // Without a session (Home) there is no composer: the take is filed under the home screen, and the first chat
  // started afterwards adopts it.
  const start = async (session: Session) => {
    if (take) return;
    const composer = composerOf();
    if (session && !composer) return toast('Open a session to dictate into its prompt', 'error');
    const current: Take = {
      takeId: '',
      session,
      base: composer?.text() ?? '',
      lastWritten: undefined,
      detached: false,
      sending: Promise.resolve(),
    };
    take = current;
    const chime = chimeOn() ? playStart() : Promise.resolve();
    try {
      const reply = startReply(await rpc().start({ sessionID: session?.id }));
      if (!reply.ok || !reply.takeId) {
        take = undefined;
        return toast("Can't start recording", 'error', reply.error ?? '');
      }
      const takeId = reply.takeId;
      current.takeId = takeId;
      update((d) => {
        d.startedAt = Date.now();
        d.mine = takeId;
      });
      await chime;
      current.capture = await openMicrophone(
        ctx.stores.prefs.value.micId,
        (pcm) =>
          void (current.sending = current.sending.then(() =>
            rpc()
              .audio({ takeId: current.takeId, pcm: toBase64(pcm) })
              .catch(() => {}),
          )),
        () => {},
      );
    } catch (error) {
      const denied = field(error, 'name') === 'NotAllowedError';
      toast(
        denied ? 'Microphone not allowed' : 'Microphone error',
        'error',
        denied ? 'Allow OpenCode to use the microphone in System Settings.' : errorText(error),
      );
      await cancel();
    }
  };

  const stop = async () => {
    const current = take;
    if (!current) return;
    take = undefined;
    update((d) => void (d.mine = ''));
    try {
      await current.capture?.stop();
      if (chimeOn()) void playStop();
      await current.sending;
      const reply = finishReply(await rpc().finish({ takeId: current.takeId }));
      if (!current.session) {
        homeSeen = new Set(ctx.sessions.list().map((s) => s.id));
        if (reply.ok && reply.text)
          toast('Recording saved', 'success', 'It shows in the Voice tab of the chat you start next.');
      }
      const composer = current.session ? ctx.screen.current()?.composer : undefined;
      if (
        reply.ok &&
        reply.text &&
        composer &&
        !current.detached &&
        composer.text() === (current.lastWritten ?? current.base)
      ) {
        composer.setText(`${current.base}${joinPrompt(current.base, reply.text)}`);
        if (reply.recording?.id) void rpc().markInserted({ sessionID: current.session?.id, id: reply.recording.id });
      }
      if (!reply.ok) toast('Nothing recorded', 'default', reply.recording?.detail);
    } catch (error) {
      toast('Recording failed', 'error', errorText(error));
    }
  };

  const cancel = async () => {
    const current = take;
    take = undefined;
    update((d) => void (d.mine = ''));
    await current?.capture?.stop().catch(() => {});
    if (current?.takeId)
      await rpc()
        .cancel({ takeId: current.takeId })
        .catch(() => {});
  };

  listen('status', (payload) => {
    const data = statusEvent(payload);
    update((d) => {
      for (const server of Object.values(d.states))
        Object.assign(server, {
          phase: data.phase,
          ready: data.ready,
          busy: data.busy,
          takeId: data.takeId,
          takeSessionID: data.sessionID,
        });
    });
    // The engine failed on the server: stop capturing.
    if (data.phase === 'idle' && take) void cancel();
  });
  listen('text', onText);

  return {
    start,
    stop,
    cancel,
    /** Whether this window is recording. */
    recording: () => take !== undefined,
    /** A chat that wasn't there when a Home recording ended takes the recording over: true once. */
    adoptable: (sessionID: string | undefined): boolean => {
      if (!sessionID || !homeSeen || homeSeen.has(sessionID)) return false;
      homeSeen = undefined;
      return true;
    },
  };
}

export type Recording = ReturnType<typeof createRecording>;
