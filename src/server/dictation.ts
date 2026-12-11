/**
 * Dictation on the server: the speech engine, the live review, and everything remembered (settings, cost, recordings).
 * The clients (the TUI and the desktop window) only capture audio and push it here, and put the text we report into
 * the prompt, so both behave the same. One take at a time.
 *
 * Events (all small, plain JSON): `status` (phase, ready, busy, which take), `text` (what the prompt should show
 * while recording) and `changed` (settings, recordings or cost changed: clients re-read `state`).
 */
import { addTranscript, addUsage, emptyCost, prune, type CallUsage, type CostTotal } from "../shared/cost.ts";
import { BYTES_PER_SECOND } from "../shared/audio.ts";
import { defaultModelId, engineSupported, MODELS, modelById, RUNTIMES, type SttModel } from "../shared/models.ts";
import type { NormalizeInput, NormalizeReply } from "../shared/protocol.ts";
import { newRecordingId, REASON, withInserted, withoutRecording, withRecording, type Recording } from "../shared/recording.ts";
import { applyReview, joinText, planReview, takeCompleted, type ReviewPlan } from "../shared/review.ts";
import { changed, defaults, speechModelId, type Settings } from "../shared/settings.ts";
import { sidecarArgs } from "../shared/sidecar.ts";
import { Live } from "../engine/live.ts";
import { modelPath, modelsFolder, runtimeReady } from "../engine/installed.ts";
import { downloadModel, installRuntime } from "../engine/runtime.ts";
import type { Options } from "../shared/options.ts";
import { logError } from "../system/log.ts";

export type Phase = "idle" | "recording" | "transcribing" | "reviewing";

const MAX_SESSIONS = 200;
/** A recording whose client sent no audio for this long is abandoned (the window closed or crashed). Audio flows ten times a second. */
const SILENCE_LIMIT_MS = 6000;
const WATCHDOG_MS = 1000;
/** Stand-in session for recordings made before a chat exists (the TUI's home screen). */
export const HOME_KEY = "home";

export interface Deps {
  options: Options;
  normalize(input: NormalizeInput): Promise<NormalizeReply>;
  storage: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> };
  emit(event: "status" | "text" | "changed", data: Record<string, unknown>): void;
  titleOf?(sessionID: string): Promise<string | undefined>;
}

interface Take {
  id: string;
  sessionID: string;
  at: number;
  live: Live;
  bytes: number;
  /** When the client last sent audio: it is also the sign that the client is still there. */
  lastAudio: number;
  heard: string;
  taken: number;
  committed: string;
  tail: string;
  reviewing: boolean;
  stale: boolean;
  reviewFailed: boolean;
  cancelled: boolean;
}

const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));

export function createDictation(deps: Deps) {
  const { options } = deps;
  let overrides: Partial<Settings> = {};
  let costs: Record<string, CostTotal> = {};
  let history: Record<string, Recording[]> = {};
  let phase: Phase = "idle";
  let ready = false;
  let busy = "";
  let take: Take | undefined;
  let counter = 0;
  let takeCounter = 0;

  const loaded = (async () => {
    try {
      overrides = ((await deps.storage.get("settings")) as Partial<Settings> | undefined) ?? {};
      costs = ((await deps.storage.get("cost")) as Record<string, CostTotal> | undefined) ?? {};
      history = ((await deps.storage.get("recordings")) as Record<string, Recording[]> | undefined) ?? {};
    } catch (error) {
      logError("dictation: loading stored state", error);
    }
  })();

  let saveTimer: ReturnType<typeof setTimeout> | undefined;
  const persist = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      for (const [key, value] of [["settings", overrides], ["cost", costs], ["recordings", history]] as const) {
        deps.storage.set(key, json(value)).catch((error: unknown) => logError(`dictation: saving ${key}`, error));
      }
    }, 300);
  };
  const touch = () => {
    persist();
    deps.emit("changed", {});
  };

  const settings = (): Settings => ({ ...defaults(options), ...overrides });
  const status = () => deps.emit("status", { phase, ready, busy, takeId: take?.id ?? null, sessionID: take?.sessionID ?? null });
  const setPhase = (next: Phase) => {
    phase = next;
    status();
  };

  const reviewEnabled = () => settings().review && !!settings().model;

  // ---------------------------------------------------------------- remembered

  const addCost = (sessionID: string, usage: "none" | CallUsage | undefined) => {
    const total = costs[sessionID] ?? emptyCost();
    const next = usage === "none" ? addTranscript(total) : addUsage(total, usage);
    delete costs[sessionID];
    costs[sessionID] = next;
    costs = prune(costs, MAX_SESSIONS);
  };
  const addRecording = (sessionID: string, recording: Omit<Recording, "id">): Recording => {
    const full: Recording = { ...recording, id: newRecordingId(recording.at, counter++) };
    const next = withRecording(history[sessionID] ?? [], full);
    delete history[sessionID];
    history[sessionID] = next;
    history = prune(history, MAX_SESSIONS);
    touch();
    return full;
  };
  const failed = (sessionID: string, at: number, durationMs: number, label: string, detail: string) =>
    addRecording(sessionID, { at, durationMs, ok: false, label, detail });

  // ---------------------------------------------------------------- showing the text

  const show = (current: Take) => deps.emit("text", { takeId: current.id, sessionID: current.sessionID, text: joinText(current.committed, current.tail) });

  // ---------------------------------------------------------------- review

  const review = async (current: Take, plan: ReviewPlan): Promise<string | undefined> => {
    try {
      const reply = await deps.normalize({
        sessionID: current.sessionID === HOME_KEY ? undefined : current.sessionID,
        model: settings().model,
        text: plan.target,
        context: plan.context || undefined,
        title: current.sessionID === HOME_KEY ? undefined : await deps.titleOf?.(current.sessionID),
      });
      if ("text" in reply) {
        addCost(current.sessionID, reply.usage ?? undefined);
        touch();
        return reply.text;
      }
      logError("review", reply.error);
    } catch (error) {
      logError("dictation review", error);
    }
    addCost(current.sessionID, undefined);
    touch();
    current.reviewFailed = true;
    return undefined;
  };

  const reviewOnce = async (current: Take) => {
    const plan = planReview(current.committed, settings().reviewWindow);
    if (!plan) return;
    const answer = await review(current, plan);
    if (answer === undefined || current.cancelled) return;
    const next = applyReview(current.committed, plan, answer);
    if (next !== undefined) current.committed = next;
  };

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
        if (!current.cancelled) show(current);
      } while (current.stale && !current.cancelled);
    } finally {
      current.reviewing = false;
    }
  };
  const idle = async (current: Take) => {
    while (current.reviewing) await new Promise((resolve) => setTimeout(resolve, 50));
  };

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
    show(current);
  };

  // ---------------------------------------------------------------- start / audio / stop

  const modelInUse = (): SttModel | undefined => modelById(speechModelId(settings(), process.platform, process.arch));
  const SETTINGS_HINT = "Open the voice settings to pick one.";

  const start = async (input: { sessionID?: string }) => {
    await loaded;
    const sessionID = input.sessionID || HOME_KEY;
    const now = Date.now();
    if (take || phase !== "idle") return { ok: false, busy: true, error: "Another window is already recording. Stop that recording first." };

    const model = modelInUse();
    const fail = (label: string, detail: string) => {
      failed(sessionID, now, 0, label, detail);
      return { ok: false, error: detail, label };
    };
    if (!model) return fail(REASON.noModel, `Unknown speech model ${settings().speechModel}. ${SETTINGS_HINT}`);
    if (!engineSupported(model.engine, process.platform, process.arch)) return fail(REASON.noEngine, `${RUNTIMES[model.engine].label} does not run on this machine. ${SETTINGS_HINT}`);
    if (!runtimeReady(model.engine)) return fail(REASON.noEngine, `${RUNTIMES[model.engine].label} is not installed. Pick the speech model in the voice settings to install it.`);
    const path = modelPath(model, options.modelsDir);
    if (!path) return fail(REASON.noModel, `${model.label} is not downloaded. Pick it in the voice settings to download it.`);

    const { chunkMs, language } = settings();
    const current: Take = {
      id: `take-${Date.now().toString(36)}-${takeCounter++}`,
      sessionID,
      at: now,
      live: new Live({
        engine: model.engine,
        args: sidecarArgs(model, { path, chunkMs, language }),
        onReady: () => {
          ready = true;
          status();
        },
        onPartial: (text) => hear(current, text),
        onFailure: (message) => {
          logError("speech engine", message);
          if (take !== current || phase !== "recording") return;
          take = undefined;
          current.cancelled = true;
          failed(sessionID, now, Date.now() - now, REASON.engine, message);
          setPhase("idle");
          deps.emit("text", { takeId: current.id, sessionID, text: "", failed: true });
        },
      }),
      bytes: 0,
      lastAudio: Date.now(),
      heard: "",
      taken: 0,
      committed: "",
      tail: "",
      reviewing: false,
      stale: false,
      reviewFailed: false,
      cancelled: false,
    };
    take = current;
    ready = false;
    current.live.start();
    setPhase("recording");
    return { ok: true, takeId: current.id };
  };

  /** One block of 16 kHz mono 16-bit little-endian samples, base64. */
  const audio = (input: { takeId?: string; pcm?: string }) => {
    const current = take;
    if (!current || current.id !== input.takeId || phase !== "recording" || typeof input.pcm !== "string") return { ok: false };
    const bytes = Buffer.from(input.pcm, "base64");
    current.bytes += bytes.length;
    current.lastAudio = Date.now();
    current.live.write(bytes);
    return { ok: true };
  };

  const finish = async (input: { takeId?: string }) => {
    const current = take;
    if (!current || current.id !== input.takeId) return { ok: false, error: "No such recording." };
    const { sessionID, at } = current;
    setPhase("transcribing");
    try {
      const durationMs = Math.round((current.bytes / BYTES_PER_SECOND) * 1000) || Date.now() - at;
      if (current.bytes === 0) {
        current.live.kill();
        const recording = failed(sessionID, at, durationMs, REASON.noAudio, "No audio reached the speech engine: the microphone may not be allowed.");
        return { ok: false, recording, text: "" };
      }
      const ended = await current.live.finish();
      if ("error" in ended) logError("speech engine (finish)", ended.error);
      const heard = ("text" in ended ? ended.text : current.heard).trim();
      if (!heard) {
        const recording =
          "error" in ended
            ? failed(sessionID, at, durationMs, REASON.engine, ended.error)
            : failed(sessionID, at, durationMs, REASON.noSpeech, "The speech engine heard no speech in the recording.");
        return { ok: false, recording, text: "" };
      }
      const found = takeCompleted(heard);
      const fresh = found.done.slice(current.taken);
      current.committed = joinText(joinText(current.committed, fresh.join(" ")), found.tail);
      current.tail = "";
      current.heard = heard;
      show(current);

      if (reviewEnabled()) {
        setPhase("reviewing");
        await idle(current);
        await reviewOnce(current);
      }
      const text = current.committed;
      addCost(sessionID, "none");
      const recording = addRecording(sessionID, {
        at,
        durationMs,
        ok: true,
        label: current.reviewFailed ? "raw text" : "success",
        text,
        raw: text === heard ? undefined : heard,
      });
      return { ok: true, recording, text };
    } catch (error) {
      logError("dictation finish", error);
      const recording = failed(sessionID, at, Date.now() - at, REASON.error, (error as Error).message);
      return { ok: false, recording, text: "" };
    } finally {
      current.cancelled = true;
      current.live.kill();
      if (take === current) take = undefined;
      setPhase("idle");
    }
  };

  const cancel = (input: { takeId?: string }) => {
    const current = take;
    if (!current || (input.takeId && current.id !== input.takeId) || phase !== "recording") return { ok: false };
    take = undefined;
    current.cancelled = true;
    current.live.kill();
    setPhase("idle");
    return { ok: true };
  };

  /** The client that was recording is gone: free the engine so another window can record. */
  const watchdog = setInterval(() => {
    const current = take;
    if (!current || phase !== "recording" || Date.now() - current.lastAudio < SILENCE_LIMIT_MS) return;
    logError("dictation", `no audio for ${SILENCE_LIMIT_MS} ms: the recording client is gone, ending the take`);
    take = undefined;
    current.cancelled = true;
    current.live.kill();
    failed(current.sessionID, current.at, Date.now() - current.at, REASON.interrupted, "The window that was recording went away or stopped sending audio, so the recording was stopped.");
    setPhase("idle");
    deps.emit("text", { takeId: current.id, sessionID: current.sessionID, text: "", aborted: true });
  }, WATCHDOG_MS);
  (watchdog as any).unref?.();

  // ---------------------------------------------------------------- install

  const install = async (input: { id?: string }) => {
    const model = modelById(String(input.id ?? ""));
    if (!model) return { ok: false, error: "Unknown model." };
    if (busy) return { ok: false, error: `Already installing ${busy}.` };
    busy = model.label;
    status();
    try {
      if (!runtimeReady(model.engine)) {
        const engine = await installRuntime(model.engine);
        if ("error" in engine) {
          logError(`install ${model.engine}`, engine.error);
          return { ok: false, error: `Install failed: ${engine.error}` };
        }
      }
      if (!modelPath(model, options.modelsDir)) {
        const downloaded = await downloadModel(model, options.modelsDir);
        if ("error" in downloaded) {
          logError(`download ${model.id}`, downloaded.error);
          return { ok: false, error: `Download failed: ${downloaded.error}` };
        }
      }
      overrides = { ...overrides, speechModel: model.id };
      touch();
      return { ok: true };
    } finally {
      busy = "";
      status();
    }
  };

  // ---------------------------------------------------------------- state for the clients

  const modelList = () =>
    MODELS.map((model) => ({
      id: model.id,
      label: model.label,
      size: model.size,
      engine: model.engine,
      group: RUNTIMES[model.engine].group,
      multilingual: model.multilingual,
      supported: engineSupported(model.engine, process.platform, process.arch),
      installed: runtimeReady(model.engine) && modelPath(model, options.modelsDir) !== undefined,
      blurb: RUNTIMES[model.engine].blurb,
      folder: model.engine === "mlx" ? "the Hugging Face cache" : modelsFolder(options.modelsDir),
      runtimeInstalled: runtimeReady(model.engine),
    }));

  const state = async (input: { sessionID?: string }) => {
    await loaded;
    const sessionID = input.sessionID || HOME_KEY;
    const current = settings();
    return json({
      phase,
      ready,
      busy,
      takeId: take?.id ?? null,
      takeSessionID: take?.sessionID ?? null,
      settings: current,
      changed: changed(current, defaults(options)),
      options: { keybind: options.keybind, recordKeybind: options.recordKeybind, submitKeybind: options.submitKeybind, modelsDir: options.modelsDir ?? null },
      speechModel: speechModelId(current, process.platform, process.arch),
      defaultSpeechModel: defaultModelId(process.platform, process.arch),
      models: modelList(),
      recordings: history[sessionID] ?? [],
      cost: costs[sessionID] ?? emptyCost(),
    });
  };

  const KEYS = new Set<keyof Settings>(["speechModel", "language", "chunkMs", "mic", "review", "reviewWindow", "enterSends", "model"]);
  const setSetting = (input: { key?: string; value?: unknown }) => {
    const key = input.key as keyof Settings;
    if (!KEYS.has(key)) return { ok: false, error: "Unknown setting." };
    overrides = { ...overrides, [key]: input.value };
    touch();
    return { ok: true };
  };
  const resetSettings = () => {
    overrides = {};
    touch();
    return { ok: true };
  };
  const removeRecording = (input: { sessionID?: string; id?: string }) => {
    const sessionID = input.sessionID || HOME_KEY;
    if (history[sessionID]) history[sessionID] = withoutRecording(history[sessionID]!, String(input.id));
    touch();
    return { ok: true };
  };
  /** A failure the client found before or while capturing (no sox, the microphone died). */
  const fail = (input: { sessionID?: string; at?: number; durationMs?: number; label?: string; detail?: string }) => {
    failed(input.sessionID || HOME_KEY, input.at ?? Date.now(), input.durationMs ?? 0, String(input.label ?? REASON.error), String(input.detail ?? ""));
    return { ok: true };
  };
  /** Moves what was recorded on the home screen to the chat that was started from it. */
  const adopt = (input: { from?: string; to?: string }) => {
    const from = input.from || HOME_KEY;
    const to = input.to;
    if (!to || to === from) return { ok: false };
    const moved = history[from] ?? [];
    const cost = costs[from];
    delete history[from];
    delete costs[from];
    const own = history[to] ?? [];
    delete history[to];
    history[to] = [...own, ...moved];
    if (cost) {
      const base = costs[to] ?? emptyCost();
      delete costs[to];
      costs[to] = {
        usd: base.usd + cost.usd,
        transcripts: base.transcripts + cost.transcripts,
        calls: base.calls + cost.calls,
        unpriced: base.unpriced + cost.unpriced,
        input: base.input + cost.input,
        output: base.output + cost.output,
        cacheRead: base.cacheRead + cost.cacheRead,
        cacheWrite: base.cacheWrite + cost.cacheWrite,
      };
    }
    touch();
    return { ok: true };
  };
  const markInserted = (input: { sessionID?: string; id?: string }) => {
    const sessionID = input.sessionID || HOME_KEY;
    if (history[sessionID]) history[sessionID] = withInserted(history[sessionID]!, String(input.id));
    touch();
    return { ok: true };
  };

  return {
    start,
    audio,
    finish,
    cancel,
    install,
    state,
    setSetting,
    resetSettings,
    removeRecording,
    markInserted,
    fail,
    adopt,
    dispose: () => {
      clearTimeout(saveTimer);
      clearInterval(watchdog);
      const current = take;
      if (current) {
        current.cancelled = true;
        current.live.kill();
      }
    },
  };
}

export type Dictation = ReturnType<typeof createDictation>;
