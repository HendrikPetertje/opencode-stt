/**
 * Voice dictation, desktop part. The window captures the microphone (browser audio, 16 kHz) and pushes it to the
 * server, which runs the speech engine and the review; the text it reports is written into the prompt while you
 * speak. There is no Node here: everything else goes through the RPC in src/rpc.ts.
 *
 *  - header button: opens the Voice tab in the side region (recordings, a settings button at the bottom)
 *  - pill above the prompt: starts a recording; while recording it shows the animation and a clock, and hovering the
 *    animation turns it into a red stop button
 */
import { Schema } from "effect";
import { createEffect, createSignal, For, on as track, Show } from "solid-js";
import { Command, ComposerPill, MenuItem, Panel, Plugin, Slot, Store, type MountedSession, type PanelTab } from "@opencode/plugin/gui";
import { costLine, clip, clock, timeOfDay } from "./src/shared/format.ts";
import { LANGUAGES } from "./src/shared/languages.ts";
import { CHUNK_CHOICES } from "./src/shared/models.ts";
import { parseOptions, REVIEW_WINDOWS } from "./src/shared/options.ts";
import type { CostTotal } from "./src/shared/cost.ts";
import type { Recording } from "./src/shared/recording.ts";
import { windowLabel, type Settings } from "./src/shared/settings.ts";
import { joinPrompt } from "./src/shared/text.ts";
import { installLeader } from "./src/gui/leader.ts";
import { Stt } from "./src/rpc.ts";
import mic from "./src/gui/icons/mic.svg?raw";
import recording from "./src/gui/icons/recording.svg?raw";

type Phase = "idle" | "recording" | "transcribing" | "reviewing";
interface ModelInfo {
  id: string;
  label: string;
  size: string;
  engine: string;
  group: string;
  multilingual: boolean;
  supported: boolean;
  installed: boolean;
  blurb: string;
  folder: string;
  runtimeInstalled: boolean;
}
interface ServerState {
  phase: Phase;
  ready: boolean;
  busy: string;
  takeId: string | null;
  takeSessionID: string | null;
  settings: Settings;
  changed: string[];
  speechModel: string;
  models: ModelInfo[];
  recordings: Recording[];
  cost: CostTotal;
}

const COLOR = {
  ok: "var(--icon-success-base, #9ccfd8)",
  bad: "var(--icon-critical-base, #eb6f92)",
  warn: "var(--icon-warning-base, #f6c177)",
  muted: "var(--text-weak, #6e6a86)",
};
const SELECTED = "var(--surface-raised-base-hover, rgba(128,128,128,.2))";
const CHUNK_SAMPLES = 1600;
const errorText = (error: unknown) => String((error as Error)?.message ?? error);

const toBase64 = (bytes: Uint8Array): string => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/** One live capture: microphone -> 16 kHz mono 16-bit blocks of 100 ms, handed to `onBlock` in order. */
async function openMicrophone(deviceId: string, onBlock: (pcm: Uint8Array) => void, onLevel: (level: number) => void) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, ...(deviceId ? { deviceId: { exact: deviceId } } : {}), echoCancellation: false, noiseSuppression: false },
  });
  const context = new AudioContext({ sampleRate: 16000 });
  const source = context.createMediaStreamSource(stream);
  const node = context.createScriptProcessor(4096, 1, 1);
  const ratio = context.sampleRate / 16000;
  let pending: number[] = [];
  let position = 0;
  node.onaudioprocess = (event) => {
    const input = event.inputBuffer.getChannelData(0);
    let sum = 0;
    for (; position < input.length; position += ratio) {
      const sample = Math.max(-1, Math.min(1, input[Math.floor(position)] ?? 0));
      pending.push(sample < 0 ? sample * 0x8000 : sample * 0x7fff);
      sum += sample * sample;
    }
    position -= input.length;
    onLevel(Math.min(1, Math.sqrt(sum / Math.max(1, input.length / ratio)) * 4));
    while (pending.length >= CHUNK_SAMPLES) {
      const block = new Int16Array(pending.slice(0, CHUNK_SAMPLES));
      pending = pending.slice(CHUNK_SAMPLES);
      onBlock(new Uint8Array(block.buffer));
    }
  };
  source.connect(node);
  node.connect(context.destination);
  return {
    /** Stops capturing and returns what is left as a last block. */
    async stop() {
      node.disconnect();
      source.disconnect();
      stream.getTracks().forEach((track) => track.stop());
      await context.close().catch(() => {});
      if (pending.length > 0) onBlock(new Uint8Array(new Int16Array(pending).buffer));
      pending = [];
    },
  };
}

export default Plugin.define({
  icons: { mic, recording },
  stores: { prefs: Store.global(Schema.Struct({ micId: Schema.String, hideIdle: Schema.optional(Schema.Boolean) }), { micId: "", hideIdle: false }) },
  setup(ctx) {
    const [store, update] = ctx.storage.memory("opencode-stt", { initial: { states: {} as Record<string, ServerState>, now: Date.now(), startedAt: 0, mine: "" } });
    const rpc = () => ctx.client.rpc(Stt) as any;
    const key = (session: MountedSession | undefined) => session?.id ?? "home";

    const apply = (session: MountedSession | undefined, state: ServerState) => update((d) => void (d.states[key(session)] = state));
    const refresh = async (session: MountedSession | undefined) => {
      try {
        apply(session, await rpc().state({ sessionID: session?.id }));
      } catch {
        // The server registers its RPC a moment after start; the next event retries.
      }
    };
    const live = () => Object.values(store.states)[0];
    const toast = (title: string, variant: "default" | "success" | "error" = "default", description?: string) =>
      ctx.toast.show({ variant, title, description });

    // ------------------------------------------------------------- recording

    interface Take {
      takeId: string;
      session: MountedSession;
      base: string;
      lastWritten: string | undefined;
      detached: boolean;
      sending: Promise<unknown>;
      capture?: Awaited<ReturnType<typeof openMicrophone>>;
    }
    let take: Take | undefined;
    const composerOf = () => ctx.screen.current()?.composer;

    const onText = (data: any) => {
      if (take && data?.takeId === take.takeId && (data.failed || data.aborted)) return void cancel();
      if (!take || data?.takeId !== take.takeId || take.detached) return;
      const composer = composerOf();
      if (!composer) return;
      // The prompt was edited since we last wrote it: leave it alone from here on.
      if (take.lastWritten !== undefined && composer.text() !== take.lastWritten) {
        take.detached = true;
        return;
      }
      const next = `${take.base}${joinPrompt(take.base, String(data.text ?? ""))}`;
      if (!String(data.text ?? "").trim()) return;
      composer.setText(next);
      take.lastWritten = next;
    };

    const start = async (session: MountedSession) => {
      if (take) return;
      const composer = composerOf();
      if (!composer) return toast("Open a session to dictate into its prompt", "error");
      const current: Take = { takeId: "", session, base: composer.text(), lastWritten: undefined, detached: false, sending: Promise.resolve() };
      take = current;
      try {
        const reply = await rpc().start({ sessionID: session.id });
        if (!reply?.ok) {
          take = undefined;
          return toast("Can't start recording", "error", String(reply?.error ?? ""));
        }
        current.takeId = reply.takeId;
        update((d) => {
          d.startedAt = Date.now();
          d.mine = reply.takeId;
        });
        current.capture = await openMicrophone(
          ctx.stores.prefs.value.micId,
          (pcm) => void (current.sending = current.sending.then(() => rpc().audio({ takeId: current.takeId, pcm: toBase64(pcm) }).catch(() => {}))),
          () => {},
        );
      } catch (error) {
        const denied = (error as Error)?.name === "NotAllowedError";
        toast(denied ? "Microphone not allowed" : "Microphone error", "error", denied ? "Allow OpenCode to use the microphone in System Settings." : errorText(error));
        await cancel();
      }
    };

    const stop = async () => {
      const current = take;
      if (!current) return;
      take = undefined;
      update((d) => void (d.mine = ""));
      try {
        await current.capture?.stop();
        await current.sending;
        const reply = await rpc().finish({ takeId: current.takeId });
        const composer = ctx.screen.current()?.composer;
        if (reply?.ok && reply.text && composer && !current.detached && composer.text() === (current.lastWritten ?? current.base)) {
          composer.setText(`${current.base}${joinPrompt(current.base, reply.text)}`);
          if (reply.recording?.id) void rpc().markInserted({ sessionID: current.session.id, id: reply.recording.id });
        }
        if (!reply?.ok) toast("Nothing recorded", "default", reply?.recording?.detail);
      } catch (error) {
        toast("Recording failed", "error", errorText(error));
      }
    };

    const cancel = async () => {
      const current = take;
      take = undefined;
      update((d) => void (d.mine = ""));
      await current?.capture?.stop().catch(() => {});
      if (current?.takeId) await rpc().cancel({ takeId: current.takeId }).catch(() => {});
    };

    // ------------------------------------------------------------- events

    const unsubscribers: (() => void)[] = [];
    const listen = (name: string, handler: (data: any) => void) => {
      try {
        unsubscribers.push(rpc().events.on(name, (envelope: any) => handler(envelope?.data ?? envelope)));
      } catch {}
    };
    listen("status", (data) => {
      update((d) => {
        for (const state of Object.values(d.states)) Object.assign(state, { phase: data.phase, ready: data.ready, busy: data.busy, takeId: data.takeId, takeSessionID: data.sessionID });
      });
      // The engine failed on the server: stop capturing.
      if (data.phase === "idle" && take) void cancel();
    });
    listen("text", onText);
    listen("changed", () => {
      const current = ctx.sessions.current();
      void refresh(current);
      for (const id of Object.keys(store.states)) {
        if (id === "home" || id === current?.id) continue;
        const other = ctx.sessions.list().find((s) => s.id === id) as any;
        if (other) void refresh(other);
      }
    });
    const ticker = setInterval(() => {
      if ((live()?.phase ?? "idle") !== "idle") update((d) => void (d.now = Date.now()));
    }, 500);
    void refresh(ctx.sessions.current());

    // ------------------------------------------------------------- settings dialog

    const reviewerModels = async (session: MountedSession | undefined): Promise<any[]> => {
      try {
        const res: any = await (ctx.client as any).model.list({ location: session ? { directory: session.directory } : undefined });
        return res?.data ?? res ?? [];
      } catch {
        return [];
      }
    };

    const set = (session: MountedSession | undefined, name: keyof Settings, value: unknown) =>
      void rpc()
        .setSetting({ key: name, value })
        .then(() => refresh(session))
        .catch((error: unknown) => toast("Couldn't save", "error", errorText(error)));

    const install = async (session: MountedSession | undefined, model: ModelInfo) => {
      const steps = [
        model.runtimeInstalled ? "" : `${model.blurb} It is installed in its own Python environment (needs uv or Python 3.11+).`,
        model.installed ? "" : `Then the model (${model.size}) is downloaded into ${model.folder}.`,
      ]
        .filter(Boolean)
        .join(" ");
      const ok = await ctx.dialogs.confirm({ title: `Install ${model.label}?`, description: steps, confirm: "Install", cancel: "Cancel" });
      if (!ok) return;
      const loading = ctx.toast.show({ variant: "loading", title: `Installing ${model.label}…`, persistent: true });
      try {
        const reply = await rpc().install({ id: model.id });
        loading.dismiss();
        reply?.ok ? toast(`${model.label} is ready and selected`, "success") : toast("Install failed", "error", String(reply?.error ?? ""));
      } catch (error) {
        loading.dismiss();
        toast("Install failed", "error", errorText(error));
      }
      void refresh(session);
    };

    const Settings = (props: { session: MountedSession | undefined; close: () => void }) => {
      const ui = ctx.ui;
      const state = () => store.states[key(props.session)];
      const [devices, setDevices] = createSignal<{ value: string; label: string }[]>([{ value: "", label: "System default" }]);
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then((list) =>
          setDevices([{ value: "", label: "System default" }, ...list.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default").map((d) => ({ value: d.deviceId, label: d.label || "Microphone" }))]),
        )
        .catch(() => {});
      const settings = () => state()?.settings;
      const model = () => state()?.models.find((m) => m.id === state()?.speechModel);
      const muted = { color: COLOR.muted } as const;
      const Row = (p: { title: string; description?: string; children: any }) => (
        <div style={{ display: "flex", gap: "16px", "align-items": "center", padding: "8px 0", "border-bottom": "1px solid var(--border-weak-base, rgba(128,128,128,.2))" }}>
          <div style={{ flex: 1, "min-width": "0" }}>
            <div>{p.title}</div>
            <Show when={p.description}><div style={{ ...muted, "font-size": "0.85em" }}>{p.description}</div></Show>
          </div>
          <div style={{ "flex-shrink": 0 }}>{p.children}</div>
        </div>
      );

      const pickSpeechModel = async () => {
        const value = await ctx.dialogs.select<string>({
          title: "Speech model",
          placeholder: "Search models",
          current: state()?.speechModel,
          options: (state()?.models ?? []).filter((m) => m.supported).map((m) => ({ title: `${m.label} · ${m.size}`, value: m.id, description: m.installed ? "installed" : "not installed", group: m.group })),
        });
        const chosen = state()?.models.find((m) => m.id === value);
        if (!chosen) return;
        if (chosen.installed) set(props.session, "speechModel", chosen.id);
        else void install(props.session, chosen);
      };
      const pickReviewer = async () => {
        const models = await reviewerModels(props.session);
        const value = await ctx.dialogs.select<string>({
          title: "Voice reviewer model",
          placeholder: "Search models",
          current: settings()?.model,
          options: models
            .filter((m) => !m.type || m.type === "chat" || m.type === "language")
            .map((m) => ({ title: m.name ?? m.modelID, value: `${m.providerID}/${m.modelID}`, description: `${m.providerID}/${m.modelID}`, group: m.providerID })),
        });
        if (value) set(props.session, "model", value);
      };

      return (
        <ui.Dialog
          size="large"
          title="Voice settings"
          description={state()?.busy ? `Installing ${state()!.busy}…` : undefined}
          footer={
            <div style={{ display: "flex", gap: "8px", "justify-content": "flex-end", width: "100%" }}>
              <ui.Button
                variant="ghost"
                size="normal"
                disabled={!(state()?.changed.length ?? 0)}
                onClick={async () => {
                  await rpc().resetSettings({});
                  void refresh(props.session);
                }}
              >
                reset to defaults
              </ui.Button>
              <ui.Button variant="contrast" size="normal" onClick={props.close}>done</ui.Button>
            </div>
          }
        >
          <Show when={settings()} fallback={<div style={muted}>Loading…</div>}>
            <div style={{ "max-height": "60vh", "overflow-y": "auto" }}>
              <Row title="Speech model" description="Models that aren't installed yet can be installed from the picker.">
                <ui.Button variant="neutral" size="normal" busy={!!state()?.busy} onClick={() => void pickSpeechModel()}>{model()?.label ?? state()?.speechModel ?? "pick"}</ui.Button>
              </Row>
              <Row title="Language" description="Only the multilingual models use it.">
                <ui.Select
                  label="Language"
                  options={Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))}
                  value={settings()!.language}
                  onChange={(value) => set(props.session, "language", value)}
                />
              </Row>
              <Row title="Chunk size" description="MLX models: smaller shows text sooner, larger is a bit more accurate.">
                <ui.Select
                  label="Chunk size"
                  options={CHUNK_CHOICES.map((ms) => ({ value: String(ms), label: `${ms} ms` }))}
                  value={String(settings()!.chunkMs)}
                  onChange={(value) => set(props.session, "chunkMs", Number(value))}
                />
              </Row>
              <Row title="Microphone" description="The input device this window records from.">
                <ui.Select
                  label="Microphone"
                  options={devices()}
                  value={ctx.stores.prefs.value.micId}
                  onChange={(value) => ctx.stores.prefs.update((d) => void (d.micId = value))}
                />
              </Row>
              <Row title="Dictate button" description="Show the Dictate button above the prompt while not recording. It always shows while dictating.">
                <ui.Switch
                  label="Dictate button"
                  hideLabel
                  checked={!ctx.stores.prefs.value.hideIdle}
                  onChange={(value) => ctx.stores.prefs.update((d) => void (d.hideIdle = !value))}
                />
              </Row>
              <Row title="Review with LLM" description="Fixes mis-heard words, software terms and punctuation as you dictate, and once more when you stop.">
                <ui.Switch label="Review with LLM" hideLabel checked={settings()!.review} onChange={(value) => set(props.session, "review", value)} />
              </Row>
              <Row title="Review window" description="How many of the latest sentences the reviewer sees and may rewrite per call.">
                <ui.Select
                  label="Review window"
                  options={REVIEW_WINDOWS.map((w) => ({ value: String(w), label: windowLabel(w) }))}
                  value={String(settings()!.reviewWindow)}
                  onChange={(value) => set(props.session, "reviewWindow", Number(value))}
                />
              </Row>
              <Row title="Reviewer model" description="Same provider as your chat model: priced. Other provider: works, but unpriced.">
                <ui.Button variant="neutral" size="normal" onClick={() => void pickReviewer()}>{settings()!.model || "pick a model"}</ui.Button>
              </Row>
            </div>
          </Show>
        </ui.Dialog>
      );
    };
    const openSettings = (session: MountedSession | undefined) => {
      void refresh(session);
      ctx.dialogs.open((dialog) => <Settings session={session} close={dialog.close} />);
    };

    // ------------------------------------------------------------- side panel

    const Voice = (props: { session: MountedSession | undefined }) => {
      const ui = ctx.ui;
      createEffect(track(() => props.session?.id, () => void refresh(props.session)));
      const state = () => store.states[key(props.session)];
      const [open, setOpen] = createSignal<string | undefined>();
      const rows = () => state()?.recordings ?? [];
      const insert = (item: Recording) => {
        const composer = ctx.screen.current()?.composer;
        if (!composer || !item.text) return toast("Open a session first", "error");
        composer.insert(joinPrompt(composer.text(), item.text));
        composer.focus();
        void rpc().markInserted({ sessionID: props.session?.id, id: item.id });
      };
      return (
        <div style={{ display: "flex", "flex-direction": "column", height: "100%", "min-height": "0" }}>
          <div style={{ display: "flex", gap: "8px", "align-items": "center", padding: "8px 12px", "flex-shrink": 0 }}>
            <ui.Icon name={ctx.icons.mic} size="small" />
            <b>Voice</b>
            <span style={{ color: COLOR.muted, "margin-left": "auto" }}>{costLine(state()?.cost)}</span>
          </div>
          <div style={{ flex: 1, "min-height": "0", "overflow-y": "auto", padding: "0 12px" }}>
            <For each={rows()}>
              {(item) => (
                <div style={{ padding: "2px 0" }}>
                  <div
                    style={{ display: "flex", gap: "8px", cursor: "pointer", padding: "3px 4px", background: open() === item.id ? SELECTED : "none" }}
                    onClick={() => setOpen(open() === item.id ? undefined : item.id)}
                  >
                    <span style={{ color: item.ok ? COLOR.ok : COLOR.bad, "flex-shrink": 0 }}>{item.ok ? "✓" : "✗"}</span>
                    <span style={{ color: COLOR.muted, "flex-shrink": 0 }}>{timeOfDay(item.at)}</span>
                    <span style={{ "white-space": "nowrap", overflow: "hidden", "text-overflow": "ellipsis" }}>{item.ok ? clip(item.text ?? "", 80) : item.label}</span>
                    <span style={{ color: COLOR.muted, "margin-left": "auto", "flex-shrink": 0 }}>{clock(item.durationMs)}</span>
                  </div>
                  <Show when={open() === item.id}>
                    <div style={{ padding: "6px 4px 10px 22px", display: "flex", "flex-direction": "column", gap: "8px" }}>
                      <div style={{ "white-space": "pre-wrap", "word-break": "break-word" }}>{item.ok ? item.text : item.detail}</div>
                      <Show when={item.raw}>
                        <div style={{ color: COLOR.muted, "white-space": "pre-wrap", "word-break": "break-word" }}>{`speech model: ${item.raw}`}</div>
                      </Show>
                      <div style={{ display: "flex", gap: "8px" }}>
                        <Show when={item.ok}>
                          <ui.Button variant="neutral" size="small" onClick={() => insert(item)}>insert</ui.Button>
                          <ui.Button variant="ghost" size="small" onClick={() => void ctx.system.copy(item.text ?? "")}>copy</ui.Button>
                        </Show>
                        <ui.Button variant="ghost" size="small" onClick={() => void rpc().removeRecording({ sessionID: props.session?.id, id: item.id })}>delete</ui.Button>
                      </div>
                    </div>
                  </Show>
                </div>
              )}
            </For>
            <Show when={rows().length === 0}><div style={{ color: COLOR.muted }}>No recordings in this session yet.</div></Show>
          </div>
          <div style={{ padding: "8px 12px", "border-top": "1px solid var(--border-weak-base, rgba(128,128,128,.25))", "flex-shrink": 0, display: "flex", "justify-content": "flex-end" }}>
            <ui.Button variant="ghost" size="small" icon="settings-gear" onClick={() => openSettings(props.session)}>settings</ui.Button>
          </div>
        </div>
      );
    };

    const tab: PanelTab = {
      id: "voice",
      get title() {
        return "Voice";
      },
      closable: "compact",
      fallback: true,
    };
    ctx.add(Panel, {
      id: "voice",
      region: "side",
      list: (input) => (input.open.includes("voice") ? [tab] : []),
      render: (props) => <Voice session={props.session} />,
    });
    ctx.add(MenuItem, (): MenuItem => {
      const session = ctx.sessions.current();
      return {
        menu: "session.panel",
        id: "voice",
        title: "Voice",
        icon: ctx.icons.mic,
        opened: !!session && ctx.layout.state(`${ctx.id}:voice`, session) !== "closed",
        run: () => {
          if (session) ctx.layout.open(`${ctx.id}:voice`, session);
        },
      };
    });

    // ------------------------------------------------------------- entry points

    // Header: opens the Voice tab in the side region.
    ctx.add(Slot, {
      at: "session.header",
      order: -7,
      render: (input) => {
        createEffect(track(() => input.session.id, () => void refresh(input.session)));
        return (
          <ctx.ui.Tooltip value="Voice">
            <ctx.ui.IconButton
              icon={ctx.icons.mic}
              label="Voice"
              variant="ghost"
              pressed={ctx.layout.state(`${ctx.id}:voice`, input.session) !== "closed"}
              onClick={() => ctx.layout.open(`${ctx.id}:voice`, input.session)}
            />
          </ctx.ui.Tooltip>
        );
      },
    });

    // Above the prompt: start, then the animation and a clock; the stop button appears on hover.
    ctx.add(ComposerPill, {
      id: "voice",
      show: (input) => {
        const state = store.states[key(input.session)] ?? live();
        const phase = state?.phase ?? "idle";
        if (state?.busy) return { icon: ctx.icons.mic, label: `Installing ${state.busy}…`, title: "Voice" };
        if (phase === "idle" && ctx.stores.prefs.value.hideIdle) return undefined;
        if (phase === "idle") return { icon: ctx.icons.mic, label: "Dictate", title: "Start dictating", run: () => void start(input.session) };
        if (phase === "recording" && !(store.mine && state?.takeId === store.mine)) {
          return { icon: ctx.icons.mic, label: "recording elsewhere", title: "Another window is recording" };
        }
        if (phase === "recording") {
          const seconds = Math.max(0, Math.round((store.now - store.startedAt) / 1000));
          return {
            icon: ctx.icons.recording,
            tone: "danger",
            label: `${state?.ready ? "" : "loading model… "}${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`,
            title: "Stop recording",
            run: () => void stop(),
          };
        }
        return { icon: ctx.icons.mic, label: phase === "reviewing" ? "reviewing…" : "finishing…", title: "Voice" };
      },
    });

    ctx.add(Command, () => ({
      id: "record",
      title: "Start or stop dictation",
      group: "Voice",
      slash: { name: "voice" },
      run: () => {
        const session = ctx.sessions.current();
        if (!session) return;
        void (take ? stop() : start(session));
      },
    }));
    ctx.add(Command, () => ({ id: "settings", title: "Voice settings", group: "Voice", run: () => openSettings(ctx.sessions.current()) }));

    // The TUI's keys: `recordKeybind` (ctrl+r) starts and stops, `submitKeybind` (<leader>r) stops, `keybind` (<leader>v)
    // opens the Voice tab. `leader` (plugin option) is the leader chord; default ctrl+o.
    const keys = parseOptions(ctx.options as Record<string, unknown>);
    const toggleRecording = () => {
      const session = ctx.sessions.current();
      if (session) void (take ? stop() : start(session));
    };
    const offKeys = installLeader(ctx.options.leader as string | undefined, [
      { bind: keys.recordKeybind, run: toggleRecording },
      { bind: keys.submitKeybind, run: () => void (take ? stop() : undefined) },
      {
        bind: keys.keybind,
        run: () => {
          const session = ctx.sessions.current();
          if (session) ctx.layout.open(`${ctx.id}:voice`, session);
        },
      },
    ]);

    return () => {
      clearInterval(ticker);
      offKeys();
      for (const off of unsubscribers) off?.();
      void cancel();
    };
  },
});
