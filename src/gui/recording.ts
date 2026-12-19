import { BYTES_PER_SECOND, outputArgs, recordArgs } from '../shared/audio.ts';
import { toBase64 } from '../shared/base64.ts';
import { finishReply, startReply, statusEvent, textEvent } from '../shared/dictation.ts';
import { joinPrompt } from '../shared/text.ts';
import { type App, errorText, type SessionRef } from './state.ts';

/** The server drops a take that sends nothing for 6 s: an empty heartbeat goes out this often, in case sox is silent. */
const HEARTBEAT_SECONDS = 2;
/** The composer may hand its text back with other spacing than was written: only the words count. */
const sameText = (a: string, b: string) => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();
/** Where sox may live: the app starts with a short PATH, so the usual folders are tried by name first. */
const SOX_PROGRAMS = ['/opt/homebrew/bin/sox', '/usr/local/bin/sox', '/usr/bin/sox', 'sox', 'sox.exe'];
/** sox's audio goes to the server in blocks of at least this many bytes (a tenth of a second). */
const LIVE_BLOCK_BYTES = BYTES_PER_SECOND / 10;
/** After a stop, sox keeps recording this long so the last words are not cut off. */
const SOX_TAIL_SECONDS = 0.3;
/** A stop sooner than this after the click is ignored. */
const MIN_TAKE_MS = 500;

/** A running sox: `stop` ends it and hands on what is left, `cancel` drops it. */
interface Source {
  stop: () => Promise<void>;
  cancel: () => void;
}

/** The recording in progress in this window. */
interface Take {
  takeId: string;
  session: SessionRef | undefined;
  /** The prompt's text when the take began: the dictated text goes behind it. */
  base: string;
  /** Whether the take has a prompt in this window to write into. */
  hasPrompt: boolean;
  lastWritten: string | undefined;
  /** Everything this window wrote into the prompt: the composer reads its text back a little late. */
  written: string[];
  /** The prompt was edited since we last wrote it: leave it alone from here on. */
  detached: boolean;
  source?: Source;
  /** Audio blocks go to the server one after the other, so they arrive in order. */
  sending: Promise<unknown>;
  stopped: boolean;
  /** When the click came, to tell a stop from the same click arriving twice. */
  clickedAt: number;
}

/**
 * Record -> server -> prompt. The window records the microphone with sox, as the terminal does, and pushes the audio
 * to the server while you speak; the server runs the speech engine and the review, and the text of its `text` events
 * goes into the prompt.
 */
export function createRecording(app: App) {
  const { ctx, rpc, toast, listen, clock } = app;
  const Audio = ctx.GetService('Audio');
  const Composer = ctx.GetService('Composer');
  const Sessions = ctx.GetService('Sessions');
  const Process = ctx.GetService('Process');
  const System = ctx.GetService('System');
  let take: Take | undefined;
  /** Sessions that existed when a Home recording ended; a chat that is not among them adopts the recording. */
  let homeSeen: Set<string> | undefined;

  const play = async (file: string) => {
    if (!app.prefs().chime) return;
    try {
      await Audio.PlayFileAsync(file, { volume: 0.6 });
    } catch (error) {
      console.warn('opencode-stt: sound failed', error);
    }
  };

  const onText = (payload: unknown) => {
    const data = textEvent(payload);
    if (take && data.takeId === take.takeId && (data.failed || data.aborted)) return void cancel();
    if (!take || data.takeId !== take.takeId || take.detached || !take.hasPrompt || !Composer.Active()) return;
    // The prompt was edited since we last wrote it: leave it alone from here on.
    if (take.lastWritten !== undefined && !take.written.some((text) => sameText(Composer.Text(), text))) {
      take.detached = true;
      return;
    }
    if (!data.text.trim()) return;
    const next = `${take.base}${joinPrompt(take.base, data.text)}`;
    Composer.SetText(next);
    take.lastWritten = next;
    take.written.push(next);
  };

  const beat = (current: Take) => {
    if (take !== current || current.stopped) return;
    void rpc('audio', { takeId: current.takeId, pcm: '' }).catch(() => {});
    task.delay(HEARTBEAT_SECONDS, beat, current);
  };

  const sendBlock = (current: Take, bytes: Uint8Array) => {
    current.sending = current.sending.then(() =>
      rpc('audio', { takeId: current.takeId, pcm: toBase64(bytes) }).catch(() => {}),
    );
  };

  /**
   * sox records the microphone and streams raw samples: they go to the server as they come, so the text appears while
   * you speak, as in the terminal. Throws when sox is not installed or dies at once.
   */
  const openSox = async (current: Take): Promise<Source> => {
    const state = app.state(current.session) ?? app.live();
    const mic = state?.settings.mic || undefined;
    const args = [...recordArgs(state?.backend ?? 'default', mic), ...outputArgs()];
    let lastError = 'sox not found: install sox (brew install sox)';
    for (const program of SOX_PROGRAMS) {
      const handle = Process.Spawn({ program, args, encoding: 'bytes' });
      let stderr = '';
      let carry: number | undefined;
      let pending: Uint8Array[] = [];
      let pendingBytes = 0;
      const flush = () => {
        if (pendingBytes === 0) return;
        const all = new Uint8Array(pendingBytes);
        let at = 0;
        for (const part of pending) {
          all.set(part, at);
          at += part.length;
        }
        pending = [];
        pendingBytes = 0;
        sendBlock(current, all);
      };
      handle.OutputBytes.Connect((stream, data) => {
        if (stream === 'stderr') {
          for (const byte of data) stderr += String.fromCharCode(byte);
          return;
        }
        let bytes = data;
        if (carry !== undefined) {
          const joined = new Uint8Array(data.length + 1);
          joined[0] = carry;
          joined.set(data, 1);
          bytes = joined;
          carry = undefined;
        }
        if (bytes.length % 2 === 1) {
          carry = bytes[bytes.length - 1];
          bytes = bytes.subarray(0, bytes.length - 1);
        }
        if (bytes.length === 0) return;
        pending.push(bytes);
        pendingBytes += bytes.length;
        if (pendingBytes >= LIVE_BLOCK_BYTES) flush();
      });
      const early = await Promise.race([handle.WaitAsync(), task.wait(0.5).then(() => undefined)]);
      if (early?.error) continue;
      if (early) {
        lastError = `sox stopped (${early.code ?? '?'}): ${stderr.trim().split('\n').pop() ?? ''}`;
        break;
      }
      handle.Exited.Connect((exit) => {
        if (current.stopped || exit.killed) return;
        toast('Recording stopped', 'error', stderr.trim().split('\n').pop() ?? 'sox exited');
        void cancel();
      });
      return {
        stop: async () => {
          await task.wait(SOX_TAIL_SECONDS);
          handle.Kill();
          await Promise.race([handle.WaitAsync(), task.wait(2)]);
          flush();
        },
        cancel: () => handle.Kill(),
      };
    }
    throw new Error(lastError);
  };

  // Without a composer (the start screen) the text goes to the clipboard. The take is filed under the home screen,
  // and the first chat started afterwards adopts it.
  const start = async (session: SessionRef | undefined) => {
    if (take) return;
    const hasPrompt = Composer.Active();
    if (session && !hasPrompt) return toast('Open a session to dictate into its prompt', 'error');
    const current: Take = {
      takeId: '',
      session,
      base: hasPrompt ? Composer.Text() : '',
      hasPrompt,
      lastWritten: undefined,
      written: [],
      detached: false,
      sending: Promise.resolve(),
      stopped: false,
      clickedAt: Date.now(),
    };
    take = current;
    app.redraw();
    const chime = play('sounds/start.wav');
    try {
      const reply = startReply(await rpc('start', { sessionID: session?.id }));
      if (reply.ok && reply.takeId && take !== current) {
        // Cancelled while the server was starting: don't leave its take behind.
        await rpc('cancel', { takeId: reply.takeId }).catch(() => {});
        return;
      }
      if (!reply.ok || !reply.takeId) {
        take = undefined;
        app.redraw();
        return toast("Can't start recording", 'error', reply.error ?? '');
      }
      current.takeId = reply.takeId;
      clock.startedAt = Date.now();
      clock.mine = reply.takeId;
      app.redraw();
      // The server drops a take that gets no heartbeat for 6 s, and the chime may take a moment.
      task.delay(HEARTBEAT_SECONDS, beat, current);
      await Promise.race([chime, task.wait(1.5)]);
      current.source = await openSox(current);
    } catch (error) {
      toast('Recording error', 'error', errorText(error));
      await cancel();
    }
  };

  const stop = async () => {
    const current = take;
    if (!current || current.stopped) return;
    // A press can reach the handler twice; a stop within half a second of the start is that, not the user.
    if (!current.takeId || Date.now() - current.clickedAt < MIN_TAKE_MS) return;
    current.stopped = true;
    take = undefined;
    clock.mine = '';
    app.redraw();
    try {
      await current.source?.stop();
      void play('sounds/stop.wav');
      await current.sending;
      const reply = finishReply(await rpc('finish', { takeId: current.takeId }));
      if (!current.session) homeSeen = new Set(Sessions.List().map((s) => s.id));
      let inserted = false;
      if (
        reply.ok &&
        reply.text &&
        current.hasPrompt &&
        Composer.Active() &&
        !current.detached &&
        [current.base, ...current.written].some((text) => sameText(Composer.Text(), text))
      ) {
        Composer.SetText(`${current.base}${joinPrompt(current.base, reply.text)}`);
        inserted = true;
        if (reply.recording?.id) void rpc('markInserted', { sessionID: current.session?.id, id: reply.recording.id });
      }
      // The text is in the prompt: give it the keyboard, so Enter sends it.
      if (current.hasPrompt && Composer.Active() && (inserted || current.lastWritten !== undefined)) Composer.Focus();
      if (!current.session && reply.ok && reply.text && !inserted) {
        System.CopyText(reply.text);
        toast(
          'Copied to the clipboard',
          'success',
          'No prompt to type into here: paste it. It also shows in the Voice tab of the chat you start next.',
        );
      }
      if (!reply.ok) toast('Nothing recorded', 'default', reply.recording?.detail);
    } catch (error) {
      toast('Recording failed', 'error', errorText(error));
    }
  };

  const cancel = async () => {
    const current = take;
    take = undefined;
    clock.mine = '';
    if (current) current.stopped = true;
    current?.source?.cancel();
    if (current?.takeId) await rpc('cancel', { takeId: current.takeId }).catch(() => {});
    app.redraw();
  };

  listen('status', (payload) => {
    const data = statusEvent(payload);
    app.patchAll({
      phase: data.phase,
      ready: data.ready,
      busy: data.busy,
      takeId: data.takeId,
      takeSessionID: data.sessionID,
    });
    // The take ending on the server (engine failure, watchdog) arrives as a `text` event with `failed` or `aborted`.
    // An `idle` status is not used for that: one can arrive just after a click, before the server has accepted the take.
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
