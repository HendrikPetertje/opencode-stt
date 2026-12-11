/**
 * Record -> speech engine -> prompt, live. sox's samples go straight to the sidecar; the text it writes appears in the
 * prompt while you speak. Finished sentences can be reviewed by a model on the way (the optional review step), and the
 * last sentences once more when you stop. One recording at a time; the text goes to the session the recording was
 * started in. Every outcome, success or failure, becomes a `Recording` in the session's list: the sidebar and the
 * modal show it, so nothing in here toasts about background work.
 */
import { engineSupported, modelById, RUNTIMES, type SttModel } from "../shared/models.ts";
import type { NormalizeReply } from "../shared/protocol.ts";
import { REASON } from "../shared/recording.ts";
import { applyReview, joinText, planReview, takeCompleted, type ReviewPlan } from "../shared/review.ts";
import { speechModelId } from "../shared/settings.ts";
import { sidecarArgs } from "../shared/sidecar.ts";
import { logError } from "../system/log.ts";
import { insertIntoComposer, type Insertion } from "./composer.ts";
import { detectBackend, missingTool } from "./engine/devices.ts";
import { Live } from "./engine/live.ts";
import { Recorder } from "./engine/recorder.ts";
import { modelPath, runtimeReady } from "./engine/installed.ts";
import { downloadModel, installRuntime } from "./engine/runtime.ts";
import { HOME_KEY, type State } from "./state.ts";

type Delivery = "prompt" | "send";

/** Everything about the recording in progress. */
interface Take {
  sessionID: string;
  at: number;
  live: Live;
  /** The speech model's text so far, as it last reported it. */
  heard: string;
  /** How many of its sentences are in `committed`. */
  taken: number;
  /** Finished sentences, with the reviewer's corrections applied. */
  committed: string;
  /** The sentence still being spoken. */
  tail: string;
  /** What the prompt holds, while we are still allowed to rewrite it. */
  insertion?: Insertion;
  /** The prompt was edited (or the text could not be placed): stop rewriting it. */
  detached: boolean;
  reviewing: boolean;
  /** More finished sentences arrived while a review was out. */
  stale: boolean;
  /** Reviews that went wrong, so the recording can say its text is unreviewed. */
  reviewFailed: boolean;
  cancelled: boolean;
}

export function createPipeline(state: State) {
  const { context, ui, setUi, settings, save, toast, setPhase } = state;
  const backend = detectBackend();
  const recorder = new Recorder();
  let take: Take | undefined;

  const modelInUse = (): SttModel | undefined => modelById(speechModelId(settings(), process.platform, process.arch));

  const failed = (sessionID: string, at: number, durationMs: number, label: string, detail: string) =>
    void state.addRecording(sessionID, { at, durationMs, ok: false, label, detail });

  const reviewEnabled = (): boolean => settings().review && !!settings().model;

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

  const render = (current: Take) => show(current, joinText(current.committed, current.tail));

  // ---------------------------------------------------------------- review

  /** One reviewer call over the last sentences; the answer is applied if that text is still what it was. */
  const review = async (current: Take, plan: ReviewPlan): Promise<string | undefined> => {
    const options = settings();
    try {
      const reply = (await state.rpc().normalize(
        {
          sessionID: current.sessionID === HOME_KEY ? undefined : current.sessionID,
          model: options.model,
          text: plan.target,
          context: plan.context || undefined,
          title: current.sessionID === HOME_KEY ? undefined : context.data.session.get(current.sessionID)?.title,
        },
        { location: state.location() },
      )) as NormalizeReply;
      if ("text" in reply) {
        state.addCost(current.sessionID, reply.usage ?? undefined);
        return reply.text;
      }
      logError("review", reply.error);
    } catch (error) {
      logError("tui review", error);
    }
    state.addCost(current.sessionID, undefined);
    current.reviewFailed = true;
    return undefined;
  };

  const reviewOnce = async (current: Take): Promise<void> => {
    const plan = planReview(current.committed, settings().reviewWindow);
    if (!plan) return;
    const answer = await review(current, plan);
    if (answer === undefined || current.cancelled) return;
    const next = applyReview(current.committed, plan, answer);
    if (next !== undefined) current.committed = next;
  };

  /** While you speak: whenever sentences were finished, review the last ones; at most one call at a time. */
  const reviewLive = async (current: Take) => {
    if (current.reviewing) {
      current.stale = true;
      return;
    }
    current.reviewing = true;
    try {
      do {
        current.stale = false;
        await reviewOnce(current);
        render(current);
      } while (current.stale && !current.cancelled);
    } finally {
      current.reviewing = false;
    }
  };

  const idle = async (current: Take) => {
    while (current.reviewing) await new Promise((resolve) => setTimeout(resolve, 50));
  };

  // ---------------------------------------------------------------- hearing

  /** New text from the speech model: finished sentences are committed, the rest is the tail. */
  const hear = (current: Take, text: string) => {
    current.heard = text;
    const found = takeCompleted(text);
    if (found.done.length < current.taken) return;
    const fresh = found.done.slice(current.taken);
    current.tail = found.tail;
    if (fresh.length > 0) {
      current.taken = found.done.length;
      current.committed = joinText(current.committed, fresh.join(" "));
      if (reviewEnabled()) void reviewLive(current);
    }
    render(current);
  };

  // ---------------------------------------------------------------- start

  const start = () => {
    const sessionID = state.viewSession();
    if (!sessionID) return toast("Open a session or the home screen before using voice input", "warning");
    const now = Date.now();
    const missing = missingTool();
    if (missing) return failed(sessionID, now, 0, missing.label, missing.detail);

    const model = modelInUse();
    if (!model) return failed(sessionID, now, 0, REASON.noModel, `Unknown speech model ${settings().speechModel}. Open the voice settings (${ui.options.keybind}) to pick one.`);
    if (!engineSupported(model.engine, process.platform, process.arch)) {
      return failed(sessionID, now, 0, REASON.noEngine, `${RUNTIMES[model.engine].label} does not run on this machine. Pick another model in the voice settings (${ui.options.keybind}).`);
    }
    if (!runtimeReady(model.engine)) {
      return failed(sessionID, now, 0, REASON.noEngine, `${RUNTIMES[model.engine].label} is not installed. Open the voice settings (${ui.options.keybind}), pick the speech model to install it.`);
    }
    const path = modelPath(model, ui.options.modelsDir);
    if (!path) return failed(sessionID, now, 0, REASON.noModel, `${model.label} is not downloaded. Open the voice settings (${ui.options.keybind}) to download it.`);

    const { chunkMs, language } = settings();
    const current: Take = {
      sessionID,
      at: now,
      live: new Live({
        engine: model.engine,
        args: sidecarArgs(model, { path, chunkMs, language }),
        onReady: () => setUi((draft) => void (draft.ready = true)),
        onPartial: (text) => hear(current, text),
        onFailure: (message) => {
          // The words heard so far stay in the prompt; the failure is the recording's outcome.
          logError("speech engine", message);
          if (take !== current || ui.phase !== "recording") return;
          take = undefined;
          recorder.cancel();
          setPhase("idle");
          failed(sessionID, now, Date.now() - now, REASON.engine, message);
        },
      }),
      heard: "",
      taken: 0,
      committed: "",
      tail: "",
      detached: false,
      reviewing: false,
      stale: false,
      reviewFailed: false,
      cancelled: false,
    };
    take = current;
    setUi((draft) => void (draft.ready = false));
    current.live.start();
    recorder.start({
      backend,
      mic: settings().mic || undefined,
      onAudio: (pcm) => current.live.write(pcm),
      onLevel: state.pushLevel,
      onFailure: (message) => {
        if (take !== current || ui.phase !== "recording") return;
        take = undefined;
        current.live.kill();
        current.insertion?.remove();
        setPhase("idle");
        failed(sessionID, now, Date.now() - now, REASON.mic, message);
      },
    });
    setPhase("recording");
  };

  // ---------------------------------------------------------------- stop

  /** `send`: the text straight to the session. `prompt`: it stays in the prompt. */
  const deliver = async (current: Take, text: string, how: Delivery): Promise<boolean> => {
    if (how === "send" && current.sessionID !== HOME_KEY) {
      // The prompt can hold text typed before dictating: submit the prompt itself so that text goes along.
      if (current.insertion && !current.detached && current.insertion.replace(text)) {
        context.keymap.dispatch("prompt.submit");
        return true;
      }
      if (!current.detached) current.insertion?.remove();
      await context.client.session.prompt({ sessionID: current.sessionID, text });
      return true;
    }
    if (current.insertion && !current.detached) return current.insertion.replace(text);
    // Nothing was placed while you spoke (a very short take, or nothing was focused): try once now.
    if (!current.insertion && state.viewSession() === current.sessionID) return insertIntoComposer(context.renderer, text) !== undefined;
    return false;
  };

  const finish = async (how: Delivery) => {
    const current = take;
    if (!current) return setPhase("idle");
    const { sessionID, at } = current;
    setPhase("transcribing");
    try {
      const seconds = await recorder.stop();
      const durationMs = Math.round(seconds * 1000) || Date.now() - at;
      if (seconds === 0) {
        current.live.kill();
        current.insertion?.remove();
        return failed(sessionID, at, durationMs, REASON.noAudio, "No audio was captured: sox may have failed to open the microphone");
      }
      // The sidecar flushes the model; the final text is what it ends up with.
      const ended = await current.live.finish();
      if ("error" in ended) logError("speech engine (finish)", ended.error);
      const heard = ("text" in ended ? ended.text : current.heard).trim();
      if (!heard) {
        current.insertion?.remove();
        if ("error" in ended) return failed(sessionID, at, durationMs, REASON.engine, ended.error);
        return failed(sessionID, at, durationMs, REASON.noSpeech, "The speech engine heard no speech in the recording.");
      }

      // Everything heard counts now, the unfinished sentence too.
      const found = takeCompleted(heard);
      const fresh = found.done.slice(current.taken);
      current.committed = joinText(joinText(current.committed, fresh.join(" ")), found.tail);
      current.tail = "";
      current.heard = heard;
      render(current);

      if (reviewEnabled()) {
        setPhase("reviewing");
        await idle(current);
        await reviewOnce(current);
      }
      const text = current.committed;
      const inserted = await deliver(current, text, how);
      state.addCost(sessionID, "none");
      state.addRecording(sessionID, {
        at,
        durationMs,
        ok: true,
        label: current.reviewFailed ? "raw text" : "success",
        text,
        raw: text === heard ? undefined : heard,
        inserted,
      });
    } catch (error) {
      logError("tui pipeline", error);
      failed(sessionID, at, Date.now() - at, REASON.error, (error as Error).message);
    } finally {
      current.cancelled = true;
      current.live.kill();
      if (take === current) take = undefined;
      setPhase("idle");
    }
  };

  // ---------------------------------------------------------------- install

  /** Installs what a model needs, in order: its engine's environment, then the model files. */
  const install = async (id: string) => {
    const model = modelById(id);
    if (!model || ui.busy) return;
    setUi((draft) => void (draft.busy = model.label));
    try {
      if (!runtimeReady(model.engine)) {
        toast(`Installing ${RUNTIMES[model.engine].label}…`);
        const engine = await installRuntime(model.engine);
        if ("error" in engine) {
          logError(`install ${model.engine}`, engine.error);
          return toast(`Install failed: ${engine.error}`, "error");
        }
      }
      if (!modelPath(model, ui.options.modelsDir)) {
        toast(`Downloading ${model.label} (${model.size})…`);
        const downloaded = await downloadModel(model, ui.options.modelsDir);
        if ("error" in downloaded) {
          logError(`download ${id}`, downloaded.error);
          return toast(`Download failed: ${downloaded.error}`, "error");
        }
      }
      save("speechModel", id);
      toast(`${model.label} is ready and selected`, "success");
    } finally {
      setUi((draft) => void (draft.busy = ""));
    }
  };

  /** Puts a finished recording's text into the prompt, on request (a click or a key). */
  const insertRecording = (sessionID: string, id: string): boolean => {
    const recording = state.recordingsFor(sessionID).find((item) => item.id === id);
    if (!recording?.ok || !recording.text) return false;
    const insertion = state.viewSession() === sessionID ? insertIntoComposer(context.renderer, recording.text) : undefined;
    if (!insertion) {
      toast("Put the cursor in the prompt first, then try again", "warning");
      return false;
    }
    state.markInserted(sessionID, id);
    return true;
  };

  const cancel = () => {
    const current = take;
    if (ui.phase !== "recording" || !current) return;
    take = undefined;
    current.cancelled = true;
    recorder.cancel();
    current.live.kill();
    current.insertion?.remove();
    setPhase("idle");
  };

  return {
    /** The record key: starts a recording, or stops it and leaves the text in the prompt. */
    record: () => {
      if (ui.phase === "recording") return void finish("prompt");
      if (ui.phase === "idle") start();
    },
    /** Stops the recording and sends the transcript without editing. */
    submit: () => {
      if (ui.phase === "recording") void finish("send");
    },
    cancel,
    install,
    insertRecording,
    dispose: () => {
      const current = take;
      if (current) current.cancelled = true;
      recorder.cancel();
      current?.live.kill();
    },
  };
}

export type Pipeline = ReturnType<typeof createPipeline>;
