# OUTLINE (for AI agents)

Read this before changing the plugin. It explains how the files fit together,
the flows, and the traps. User docs are in `README.md`.

## What it is

An OpenCode **V2** plugin (`@opencode/plugin` 2.3.x) with three halves loaded from one package (`package.json`
`exports`: `.` -> `index.ts`, `./tui` -> `tui.tsx`, `./gui-experimental` -> `dist/gui-experimental.cjs`, built from
`gui.tsx`), plus a Python **sidecar** (`sidecar/stt_sidecar.py`) that runs the speech model. Speech-to-text only.

**The server owns dictation; clients only capture audio and show text.**

- **Server half** (`index.ts` -> `src/server/`): `services/recording.ts` runs the speech engine (the sidecar, via
  `src/server/engine/live.ts`), the live review (`repositories/reviewer.ts`), installs engines and models, and remembers **settings, cost
  and recordings** (server `ctx.storage`, keys `dictation:*`). One take at a time, server-wide. It lives on
  `globalThis.__opencodeSttServer` (one copy per location / hot reload; `latest` points at the newest copy's emit,
  storage and normalizer).
- **Clients** capture the microphone and push 16 kHz mono s16le blocks with `audio`, and write the text of the `text`
  events into the prompt:
  - **TUI** (`tui.tsx` -> `src/tui/`): records with `sox` (`src/tui/recorder.ts`, in the terminal process, so the
    terminal's microphone permission applies). A thin client: `state.ts` mirrors the server's `state` per session,
    `pipeline.ts` records, pushes audio and inserts text (`composer.ts`). The only setting it keeps itself is
    `footerIcon` (TUI durable storage).
  - **Desktop** (`gui.tsx`): records with the browser microphone (`getUserMedia`, ScriptProcessor at 16 kHz) and has
    its own `prefs` store (`micId`, `hideIdle`, `chime`). Header mic button -> Voice tab in the side region
    (recordings, sticky settings button); the header button shows only while `hideIdle` is on (otherwise the pill's
    gear is the way in); settings dialog; a `ComposerPill` above the prompt (start, then animation + clock, red
    stop on hover of the icon, via a `:hover` rule inside the animated SVG; while the model loads or the take is
    finishing/reviewing an orange `spinner.svg` icon, the clock resting at 0:00 until `ready`); `<leader>`/`ctrl+r` keys through
    `src/gui/leader.ts` (leader chord `ctrl+o`, option `leader`). Home screen: no composer and no pill, so
    `HomeDictate` (slot `window.bottom`, `position: fixed`; `HOME_BUTTON` sets the offset) draws a Dictate button (always
    the full label, `hideIdle` is ignored there) with a settings gear that fades in beside it on hover. An invisible
    hit area (`inset` on the `z-index: -1` div) keeps the hover alive around the button and the gear. A Home take (also a draft chat before its folder is chosen: the host gives plugins no composer there) is
    filed under `home`; the text is typed into the page's own prompt element when `src/gui/prompt.ts` finds one (best effort,
    host markup, re-check after upgrades), else copied to the clipboard; the first chat not in `homeSeen` (the sessions that existed when the take
    ended) adopts it (`adopt`), and the user inserts it from that chat's Voice tab. While loading, finishing or reviewing
    the Home button crossfades the recording animation and an orange spinner (`StateIcon`).
    **Gear in a chat**: a pill (`ComposerPill`) can hold no second icon and has no hover, so `SessionGear` (same slot)
    finds the host's pill button in the DOM (`PILL_SELECTOR` + `aria-label` "Start dictating", i.e. the pill's
    `title`) and floats a gear beside it while the pointer is within 16px above / 76px right of it. Both gears are only
    shown while idle and fade out the moment a take starts. It depends on the host's pill markup: re-check after
    OpenCode upgrades, and change the pill's idle `title` only together with `PILL_SELECTOR`.
    **Sounds**: `src/gui/sounds/start.wav` / `stop.wav` (generated, inlined into the build with `?inline`), played with
    an `Audio` element inside the click or key press (browsers block audio created after an await). The start sound is
    awaited before the microphone opens so it is not recorded; the stop sound plays after `capture.stop()`. The
    `chime` pref (settings dialog "Start and stop sounds", default on) switches both.
- **Sidecar**: stdin = raw 16 kHz mono s16le PCM, stdout = JSON lines (`ready`, `partial`, `final`, `error`), see
  `src/shared/sidecar.ts`. Closing stdin is the stop signal: the sidecar feeds the model 2 s of silence until everything
  is flushed, then writes `final`. Engines: `sherpa` (sherpa-onnx, CPU) and `mlx` (mlx-audio, Apple GPU).

RPC (`src/rpc.ts`): `config`, `normalize` (the review call), `state`, `start`, `audio`, `finish`, `cancel`, `install`,
`setSetting`, `resetSettings`, `removeRecording`, `markInserted`, `fail` (a client-side failure becomes a recording),
`adopt` (home recordings -> the new chat). Events: `status` (phase, ready, busy), `text` (what the prompt should show),
`changed` (re-read `state`). The `state` payload is `ServerState` in `src/shared/dictation.ts`.

The halves talk only through the RPC contract in `src/rpc.ts` and the types in
`src/shared/protocol.ts`. The TUI and the sidecar talk through the pipes.

Registered in `~/.config/opencode/opencode.jsonc` as
`{ "package": "./configured-plugins/opencode-stt", "options": { "model": "provider/model", ... } }`.
It lives in `configured-plugins/`, not `plugins/`: OpenCode auto-loads every
directory under `plugins/` **without options**. Not in `cli.json`: the `./tui`
export is loaded from the same entry (this is how auto-mode and agent-dashboard
work). The structure follows agent-dashboard's.

Derived from [renjfk/opencode-voice](https://github.com/renjfk/opencode-voice)
(MIT, Soner Koksal): `engine/recorder.ts`, `shared/audio.ts` and the review
prompt in `shared/prompt.ts`. Keep the attribution in `LICENSE`.

The earlier whisper.cpp version (record to wav, transcribe after stopping,
normalize with alternatives as tabs) is the `main` branch before
`feat/live-transcribe`.

## Data flow

```
  client (TUI process, or desktop window)                     server process (Bun)
┌──────────────────────────────────────────┐   audio (RPC)   ┌───────────────────────────────────────┐
│ microphone: sox (TUI) / getUserMedia (GUI)│ ──────────────▶ │ server/services (one take at a time)   │
│  16 kHz mono s16le blocks, ~100 ms        │                 │  ├─ engine/live ─▶ python sidecar      │
│                                          │ ◀── `text` ──── │  │    stdin PCM / stdout JSON          │
│ prompt: composer.ts (TUI) / composer API  │   events        │  ├─ hear(): sentences ─▶ committed+tail│
│  (GUI) writes the text of `text` events   │ ◀── `status` ── │  ├─ review ─▶ reviewer.ts ─▶ provider │
│                                          │ ◀── `changed` ─ │  └─ stores: settings · cost · recordings│
│ UI: sidebar/modal (TUI), Voice tab,       │   state (RPC)   └───────────────────────────────────────┘
│  pill, settings dialog (GUI)              │
└──────────────────────────────────────────┘
```

Rules of thumb: only the server calls models, runs the engine and remembers anything; only a client touches the
microphone and the prompt (it needs the user's microphone permission and the user's composer); `src/shared` is pure
and used by all; the architecture test (`src/architecture.test.ts`) keeps it so. Audio is pushed, not pulled: a client
that stops sending is abandoned after 6 s (`services/recording.ts` watchdog) so one dead window never blocks the others.

## Layout

```
index.ts          server entry: creates the Server, registers the RPC. No logic.
tui.tsx           TUI entry: Plugin.define({ id, setup: setupApp })
gui.tsx           desktop entry (built to dist/gui-experimental.cjs): Plugin.define({ ...declarations, setup: setupApp })
sidecar/          stt_sidecar.py: the Python side (no tests; exercised by hand, see Testing)
src/rpc.ts        the RPC contract (Stt)
src/shared/       pure code and types used by every half (also `dictation.ts`: ServerState, ModelInfo, the reply parsers;
                  `values.ts`: field / isRecord / oneOf / stringList for unknown data)
src/utils/        Node helpers used by more than one half: log.ts, paths.ts (stateDir, dataDir, huggingFaceHome),
                  devices.ts (sox backend, input devices, `onPath`, `missingTool`), log-folder.ts, json.ts, timeout.ts
src/server/       server only
  types.ts        Dictation (the one take state), Take, Deps, Shared, the RPC input shapes
  context.ts      createServer(ctx): options, the reviewer, the process-wide shared object
  engine/         the speech engine, no UI: live (the sidecar process), runtime (uv/pip installs, model downloads),
                  installed (where things are on disk)
  repositories/   process-state (globalThis), dictation-state (creates the Dictation and reads what is stored), store
                  (persist, cost, recordings), reviewer (the review call, its two hooks), prompt-file
  services/       recording (start, audio, finish, cancel, watchdog), review (live review, `hear`), install,
                  state-payload, settings (setSetting, adopt, ...), notify (status, text events)
  controllers/    rpc.ts: registers the methods and the `latest` copy
src/gui/          desktop only: app.tsx (registrations), state.ts, recording.ts (microphone -> server -> prompt),
                  actions.ts, capture.ts (getUserMedia), sounds.ts, theme.ts, declarations.ts, types.ts, leader.ts,
                  icons/, sounds/, components/ (SettingsDialog, VoicePanel, HomeDictate, SessionGear)
src/tui/          TUI only
  app.tsx         registers the slots and the keys, builds the pieces below
  state.ts        thin client of the server: per-session `ServerState`, meter level, toasts, `footerIcon`
  pipeline.ts     records with sox, pushes audio, writes the server's text into the prompt, delivers it
  recorder.ts     the sox process (it runs in the terminal's process, so the terminal's microphone permission applies)
  composer.ts     inserts text into the focused text input (the prompt); an Insertion can be replaced or removed
  pickers.ts      the selection dialogs behind the settings rows
  commands.ts     the key layer (record, submit, cancel, open)
  actions.ts      the Actions interface the components use (open the modal, insert a recording, record)
  theme.ts        icons and palette
  components/     Solid components only: widgets.tsx (sidebar + live row + footer status + idle icon),
                  recording-row.tsx, modal.tsx (shell), recordings-view.tsx, settings-view.tsx
src/tests/        test helpers (`defined`)
```

`src/shared/`: `options.ts` (plugin options, `parseModel`, `REVIEW_WINDOWS`),
`settings.ts` (`Settings`, `ROWS`, `ACTIONS`, `PICKERS`, `toggle`, `changed`,
`speechModelId`, `windowLabel`), `models.ts` (engines/`RUNTIMES`, the model
catalog, platform default, cache names), `languages.ts`, `review.ts` (the sentence
logic, see below), `sidecar.ts` (protocol parsing, sidecar arguments), `cost.ts`
(`CostTotal`, `addUsage` = one review call, `addTranscript` = one transcript),
`recording.ts` (`Recording`, `REASON`, list helpers), `format.ts`, `audio.ts` (sox
args, pactl parsing, `pcmRms`, `levelOf`), `text.ts` (`joinPrompt`), `prompt.ts`
(system prompt, question, `cleanAnswer`), `protocol.ts` (`NormalizeInput`,
`NormalizeReply`).

Import rules, enforced by `src/architecture.test.ts` (it fails with the
offending import):

- `shared` is pure: no `node:`, UI or `@opencode` imports, only itself.
- `utils` uses only Node, `shared` and itself.
- The server half never imports `src/tui`, `tui.tsx`, `.tsx` files or UI packages.
- Inside the server, repositories never import services or controllers, and services never import controllers.
- The desktop half (`gui.tsx`, `src/gui`) has no Node: only `shared`, `src/rpc.ts`, itself and `@opencode/plugin/gui`.
- The TUI half never imports `src/server`, `index.ts` or the server plugin API
  (`@opencode/plugin`, `@opencode/plugin/rpc`). `@opencode/plugin/tui` is fine.
- `src/server/engine` has no UI or OpenCode imports and knows only itself, `shared` and `utils`.
- TUI components never import the process code (`recorder`, `live`, `runtime`) or `node:child_process`.
- `rpc.ts` imports only `@opencode/plugin/rpc`.
- Only the server half and `rpc.ts` use the server plugin API.

New code goes where the rules put it: logic without side effects in `shared`
(with a colocated `*.test.ts`), anything that spawns or reads files in
`src/server` or `utils`, anything that draws in a `components` folder.

## The live flow

The logic below (hearing, sentences, review, finishing) lives in **`src/server/services`** (`recording.ts`, `review.ts`); the clients only differ
in how they capture and how they write the prompt. `src/tui/pipeline.ts` is the TUI client: `record` -> `start` RPC
-> sox -> `audio` pushes -> `finish` RPC -> deliver. Where the text below says "the pipeline", read the server for
hearing/review/outcomes and the client for the microphone and the prompt. A client reports its own failures (no sox, a
dead microphone) with `fail`, which makes them recordings too.

`createPipeline(state)` owns one `Recorder` and one `Take` (the recording in
progress). **Every outcome is a `Recording`** (`shared/recording.ts`) added with
`addRecording` (on the server): a success has `label` (`success`, or `raw text` when a
review failed), `text` and `raw` (the speech model's text, when the review
changed it); a failure has a short `label` from `REASON` and the full `detail`.
**Nothing in the pipeline toasts** (only `install` does: the user just asked).

1. `record` (key): idle -> `start()`; recording -> `finish("prompt")`. `submit` ->
   `finish("send")`. `cancel` kills sox and the sidecar and takes the live text
   out of the prompt (`Insertion.remove`).
   **Home screen**: `state.viewSession()` returns the stand-in `HOME_KEY`, so the
   first message of a chat can be dictated. Recordings and cost go under it;
   reviews run without a sessionID (`generate.text`, unpriced); `submit` only
   inserts. `state.adoptPending()` moves them to the first new session.
2. `start()`: needs a session or home, `sox`, a known speech model that runs on
   this machine (`engineSupported`), its engine installed (`runtimeReady`) and its
   files on disk (`modelPath`); otherwise a failed `Recording`. It spawns the
   sidecar (`Live`) first and then sox: **audio recorded while the model loads
   (about 3 s) waits in the stdin pipe**, nothing is lost. `ui.ready` flips when
   the sidecar says `ready` (the live row shows `loading model…` until then).
3. Hearing: every `partial` is the speech model's whole text so far. `hear()`
   runs `takeCompleted` over it: sentences finished (a `.?!` followed by more
   text) beyond `take.taken` are appended to `take.committed`; the rest is
   `take.tail`. The prompt shows `committed + tail` (`render`/`show`): the first
   call inserts (`insertIntoComposer`, retried until something is focused), later
   calls `Insertion.replace`. If `replace` fails the user edited the prompt:
   `take.detached`, and the pipeline never touches the prompt again.
   Sentences are counted, not offset, because the engine may re-render the text.
4. Live review (`reviewEnabled()` = setting on and a reviewer set): whenever
   sentences were committed, `reviewLive` sends `planReview(committed, window)`
   (the last N sentences as `<revise>`, the earlier ones as `<context>`), then
   `applyReview` swaps the answer in if that text is still what it was (text
   that grew behind it is kept; a stale answer is dropped). One call at a time:
   more sentences while one is out set `stale` and run another round. The
   unfinished tail is never sent.
5. `finish()`: phase `transcribing` (shown as `finishing…`); `recorder.stop()`
   (SIGINT so sox flushes, SIGKILL after 2 s; resolves after sox's stdout closed,
   so every sample was handed to `Live.write`), then `Live.finish()` closes the
   sidecar's stdin and waits for `final` (60 s cap, falling back to the last
   partial). **This is why the end is never cut off**: the sidecar pads with
   silence and steps until the model is empty. An engine error with words already
   heard still delivers those words. Then everything heard is committed (the tail
   too), phase `reviewing` waits for a live review in flight and runs one more
   `reviewOnce`, and `deliver`: `send` -> `Insertion.replace(text)` and then
   `keymap.dispatch("prompt.submit")`, so the whole prompt goes (text typed before
   dictating included); when that is not possible (no insertion, or detached) the live
   text is removed and the dictation alone goes through `client.session.prompt`;
   `prompt` -> `Insertion.replace(text)` (false = detached
   = `inserted: false`, the user clicks the recording to insert it).
6. `install(id)`: the picker's confirm runs it. If the engine is not ready:
   `installRuntime` (uv venv + `uv pip install`, or python venv + pip; marker file
   `.stt-ready` after an import check); then `downloadModel` (MLX: huggingface_hub
   `snapshot_download` with `allow_patterns` so the .nemo/.gguf are skipped; sherpa:
   curl the archive to a `.part`, `tar xjf` into a staging folder, rename). `ui.busy`
   holds the label meanwhile. Selected on success.

There is **no plugin API to write into the composer** (V2 2.3: `tui.prompt.append`
is an event type with no publisher). `composer.ts` therefore takes
`context.renderer.currentFocusedRenderable` and, when it has `insertText`
(OpenTUI's `EditBufferRenderable`, which the prompt textarea is), inserts the
text at the cursor, with a leading space (`shared/text.ts` `joinPrompt`) when the
prompt already has text. `locate()` finds where it went (cursor first, then the
common prefix, each candidate verified exactly); an unclear case gives no
`replace`, never a wrong guess. This relies on **no dialog having taken focus**.
It is duck-typed on purpose (no OpenTUI import). Live dictation calls `replace`
about ten times a second; `setText` moves the cursor, so it is put back.

Phases: `idle | recording | transcribing | reviewing`, in the memory store;
`setPhase` stamps `startedAt` and zeroes the meter.

### `shared/review.ts`

- `takeCompleted(text)`: splits finished sentences off the front. Boundary =
  `[.?!]` plus closing quotes/brackets, then whitespace. A dot inside a token
  (`v1.2`, `example.com`) is none. `e.g. foo` would split: accepted.
- `planReview(text, window)`: `{context, target, start}`; window 0 = everything.
- `applyReview(text, plan, answer)`: the target must still be at `start`.

## The review call (`src/server/repositories/reviewer.ts`)

Same approach as auto-mode's reviewer, see its OUTLINE for the background.

- **Preferred: `ctx.session.generate({ sessionID, prompt })`**: a transient call
  on the user's session (no new session, nothing in history) that returns
  `text`, `cost` and `tokens`. The prompt ends with `[stt <nonce>]`.
  - `experimental.model.resolve` hook (kind `generate`, session has a pending
    call): swaps in the reviewer model. It can only pick a model from the
    session's own provider; otherwise it marks the call `mismatch`.
  - `generate` hook: when the last message ends with a pending nonce, replaces
    `system` with the review prompt, keeps **only that last message** (no
    conversation reaches the reviewer), clears `tools`, sets `maxTokens` (1 on a
    mismatch, to waste as little as possible).
  - The answer is trusted only if the `generate` hook marked the entry `shaped`.
- **Fallback: `generate.text`** with system + question in one prompt. Used for
  `session + provider` pairs in `textOnly` and for the rest of the process once
  the session path failed or the hook did not run (`shared.broken`). It reports no
  cost: `usage: null`, which the TUI records as an unpriced call (a `+`).
- The question (`questionPrompt`) is `Session title`, an optional `<context>`
  block and the `<revise>` block; the system prompt is fixed per plugin so
  providers can cache it. `cleanAnswer` strips fences, `<revise>` tags and
  wrapping quotes. An empty answer is an error.
- `maxTokens` = `min(4096, 200 + 2 * text length)`.
- No `sessionID` in the input -> `generate.text` only.

All mutable state (`pending`, `textOnly`, `broken`, `counter`) lives on
`globalThis.__opencodeStt` and is shared by every plugin copy in the server
process: the server runs one copy per location and a new one on every hot reload,
hooks run in the session's copy, and the TUI's RPC can land in another. Create
new mutable state there too, and mutate it in place.

`createServer` (`src/server/context.ts`) sets the reviewer up in a try block: if its hooks fail, the error is
logged, `config` still works, and `normalize` answers
`{ error: "The normalizer could not start; see the log" }`; the TUI then keeps the
speech model's text.

## State and where it lives

| State | Where | Notes |
|---|---|---|
| Plugin options | server (`parseOptions(ctx.options)`) | Reach clients through RPC `config` and the `state` payload (`options`) |
| `settings` overrides | server `ctx.storage` key `dictation:settings` | Only keys the user changed; `settings()` = `defaults(options)` + overrides. Empty `speechModel` = platform default. Shared by the TUI and the desktop |
| Cost per root session | server `dictation:cost` | `{ [rootID]: CostTotal }`, least recently used first, pruned to 200 |
| Recordings per root session | server `dictation:recordings` | newest first, 50 per session, same pruning. `adopt` moves the home screen's to the new chat |
| Take, engine, phase, `busy`, `ready` | server memory (`globalThis.__opencodeSttServer`) | One take server-wide; gone on a server restart |
| TUI: `footerIcon` | TUI `storage.store("local")` | The only setting kept per terminal UI |
| Desktop: `micId`, `hideIdle`, `chime` | GUI `Store.global("prefs")` | Per desktop app (the microphone is that machine's) |
| TUI mirror of the server | TUI `storage.memory("opencode-stt")` | `ServerState` per session, phase, level, frame |
| Normalizer state | `globalThis.__opencodeStt` | See above |
| Audio | **nowhere** | microphone -> RPC -> sidecar stdin. Never written to disk |
| Python environments | `~/.local/share/opencode-stt/venv-mlx`, `venv-sherpa` | `dataDir()`; marker `.stt-ready` |
| Models | MLX: `~/.cache/huggingface/hub`; sherpa: `~/.local/share/opencode-stt/models` (or `modelsDir`) | The sidecar runs with `HF_HUB_OFFLINE=1` and gets the snapshot folder |
| Logs | `~/.local/state/opencode-stt/plugin.log` | Latest 1000 lines |

**RPC replies and events must be plain JSON.** A field set to `undefined` (for instance `Recording.raw`) fails the whole
call with `rpc.invalid_output`; `index.ts` runs every reply and event through `json()`. Keep it that way for new methods.

## Client <-> server

| Method | Does |
|---|---|
| `config` | the parsed `Options` |
| `state {sessionID}` | `ServerState`: phase, settings, models (with `installed`), recordings, cost |
| `start {sessionID}` | begins a take; `{ ok, takeId }`, or `{ ok: false, busy }` when another window records |
| `audio {takeId, pcm}` | one base64 block; also the heartbeat |
| `finish {takeId}` | flushes, reviews, returns `{ ok, text, recording }` |
| `cancel {takeId}` | drops the take |
| `install {id}`, `setSetting`, `resetSettings`, `removeRecording`, `markInserted`, `fail`, `adopt` | as named |
| `normalize` | the review call itself (the server also calls it directly) |

Events: `status` (phase, ready, busy, takeId, sessionID), `text` (`takeId`, the text the prompt should show; `failed` /
`aborted` end the take), `changed` (re-read `state`). Event subscriptions are live only: a client re-reads `state` on
start and on `changed`. Other windows follow `status` (the TUI shows only the transcribing/reviewing phases, the desktop
pill says "recording elsewhere"), they never act on another window's `text`.

## The UI

- **Sidebar** (`ui/widgets.tsx`, slot `sidebar.content`): title row (mic, "Voice",
  the session price), the **live row**, the latest 5 recordings, `… N more`. It
  follows the route for the session, not the slot's `sessionID`.
  - **Live row**: rendered only while `ui.phase !== "idle"`. Recording: blinking
    dot, `loading model…` until `ui.ready`, then `recording`, and the clock.
    `finishing…` / `reviewing…` with the spinner otherwise.
  - **Click** a successful row -> `actions.insert`; a failed row ->
    `actions.open(sessionID, recordID)`; the title and `… more` open the modal.
- **Footer status** (two claims on `prompt.footer.status`): `RecordingStatus`
  (`prepend`, far left, only while recording: mic, level bar, clock) and
  `FooterIcon` (`append`, idle mic / spinner when there is no sidebar). **Do not
  use `replace`** on this slot: it would hide `esc interrupt` and other plugins'
  claims.
- **Modal** (`ui/modal.tsx`): recordings view (list + preview, `a`/enter insert,
  `dd` remove) and settings view (`ROWS`; actions run, pickers open a dialog,
  `review` toggles). `c` switches. A picker (`ui.dialog.select`) replaces the
  modal, saves, and calls `reopen`.
- **Speech model picker** lists the catalog filtered by `engineSupported`, with
  installed / not installed; a model that is not ready asks for confirmation and
  runs `pipeline.install`.
- Colours follow the terminal palette via `RGBA.fromIndex` with Rosé Pine hex
  fallbacks (`ui/theme.ts`).

## Patterns to keep

- **Pure modules + thin glue.** Logic in `shared` with colocated tests; the
  entries and `state`/`pipeline`/`ui` only wire things up.
- **A failure never loses the user's words, and never pops up.** A review error
  keeps the speech model's text; an engine error after words were heard keeps
  them; every outcome is a `Recording` in the sidebar. Toasts only for what the
  user just asked for (an install, a click that could not insert). A new failure
  gets a short `REASON` label (sidebar width!) and a full `detail`.
- **Audio stays in memory and local.** Never write it to disk, never upload it.
  Only transcript text (up to the window) and the session title go to the
  reviewer; do not add conversation history to its input.
- **Never write inside the config dir or a project** at runtime: OpenCode watches
  them and reloads plugins in a loop. Logs go to `stateDir()`, environments and
  models to `dataDir()` / the HF cache.
- **Survive hot reloads.** Editing any plugin file reloads it in the running
  server and can pair a new file with an older copy of a `src/*` module. Give new
  options or state fields a fallback where they are read, and keep shared
  server state on `globalThis.__opencodeStt`. Restart OpenCode after larger
  changes. A type error in the plugin crashes OpenCode: develop with the plugin
  entry commented out of `opencode.jsonc`, and check with tsc/bun test in podman.
- **Don't shadow Solid imports** in components, and guard optional values with
  `<Show keyed>` instead of `cond() ? (...) : ...` (see auto-mode's OUTLINE).
- **No `pkill`.** `Live` and `Recorder` track their own child processes.
- **Keybinds** are commands with ids (`opencode-stt.record`, `.submit`, `.cancel`,
  `.open`) so `cli.json` can override them. Only some have a default bind. Enter is
  a second layer in `commands.ts` (priority 100, `enabled` only while
  `ui.phase === "recording"` and the `enterSends` setting is on) that runs `submit`;
  whether it beats the prompt's own Enter handling is unverified in a running OpenCode.
  `submit` submits the prompt as it shows (what was typed before dictating plus the
  dictation) through `prompt.submit`. Only the fallback (prompt edited during the take,
  or nothing was inserted) sends the dictated text alone.

## Testing

```sh
bun run verify   # typecheck (both tsconfigs) + Biome + tests + desktop build + dependency check
```

`bun install` first. `bun run typecheck` is the only type check: OpenCode loads the TypeScript directly and Bun
doesn't check types. Biome (`biome.json`) has `noExplicitAny` and `noNonNullAssertion` as **errors**: type unknowns with
`unknown` and `src/shared/values.ts`; a `!` is only allowed with a `biome-ignore` comment that says why it can't be null
(tests use `defined()` from `src/tests/helpers.ts`). Markdown is left alone by Biome.

Covered by tests: everything in `src/shared` (sentence logic, models, options,
settings, prompt, protocol, cost), `composer.test.ts` (insert/replace/remove
against a fake text input) and `src/server/engine/installed.test.ts` (disk lookups).

**Not** covered: anything that needs a microphone, a real OpenCode, a provider or
the engines: the recorder's sox process, `live.ts`, `runtime.ts`, the pipeline, the
hooks, the Solid components. How the sidecar and its wrappers were checked by
hand (re-do after changing them): feed a PCM file at real-time pace into
`sidecar/stt_sidecar.py` (sherpa in a podman `python:3.12-slim` with
`pip install sherpa-onnx numpy`; MLX in a uv venv with `mlx-audio` on the Mac) and
check partials arrive and `final` comes within a second of closing stdin. A Bun
script that calls `installRuntime`, `modelPath` and `Live` against a temp
`XDG_DATA_HOME` exercised the whole TS side without OpenCode. The server's RPC can be driven the same way with a
fake `ctx` (a fake `python` in a temp `XDG_DATA_HOME/opencode-stt/venv-sherpa/bin` that prints the sidecar's JSON lines
replaces the engine); never call anything there that opens a folder or the microphone.
Test audio: `say -v Samantha -o t.aiff "..."` and
`sox t.aiff -t raw -r 16000 -c 1 -b 16 -e signed-integer t.pcm`.

## Findings worth keeping

- **No text prompt for Nemotron.** It is an RNN-T acoustic model; the only
  conditioning is the language-ID prompt of 3.5. Technical vocabulary is the
  review's job.
- **Hotword boosting (sherpa-onnx)** exists for streaming Nemotron since
  sherpa-onnx PR #3895 (`modified_beam_search` + `hotwords_file`, needs `bpe.vocab`
  which the model archives do not ship). Tried with a `tokens.txt`-derived vocab:
  scores 3 and 6 changed nothing, 10 over-fired badly (words repeated). Left out.
  mlx-audio only decodes greedily and exposes no boosting.
- **Quality on a short technical sentence** (`say`-generated): MLX English kept
  "I" and "OpenCode" and added the final period; sherpa 560 ms dropped "I" and
  wrote "open code". Both mangle "kubectl".
- MLX English: NVIDIA's own repo is 2.5 GB (fp32 safetensors), so the default is the
  community 4-bit conversion `animaslabs/nemotron-speech-streaming-en-0.6b-mlx-4bit`
  (618 MB; the 8-bit is 886 MB). Both load with mlx-audio 0.6.10 and gave the same
  text as fp32 on three test clips, except 4-bit wrote "heav'n" and "blest" in one
  (an upstream-reference clip with old spelling). `lightsofapollo/...-8bit` (664 MB)
  is written for parakeet_mlx, not mlx-audio: not used. Sherpa English int8 is 464 MB.
- mlx-audio 0.6.10 (PyPI, 2026-12-07, Python >= 3.11) has Nemotron streaming
  support; `create_streaming_session(language=, transcription_delay_ms=)`.
- speech-swift (`brew install speech`) has a Nemotron CLI but it takes files, and
  its MLX bundles are 3.5 only; not used.

## Known gaps

- The session gear on a chat's pill is positioned from the host's DOM (`PILL_SELECTOR`); a pill aligned to the
  window's right edge is not handled (the gear would land beyond it).
- The Home button's place (`HOME_BUTTON`, centred, 170px from the bottom) is a guess: the plugin API gives no Home
  slot or prompt position. Check it after OpenCode upgrades. Draft sessions (no session either) show it too. The
  gui build (`dist/`, gitignored) is not type-checked by vite; it was built in a podman node:22 container.
- Inserting into the prompt depends on the prompt having focus and being an
  `insertText`-capable renderable. Checked by type only (no OpenTUI in the test
  setup); verify after OpenCode upgrades. When it fails the recording stays in the
  list, marked "not inserted".
- The whole live flow has not been run in a real OpenCode yet (as of the branch
  creation): rewriting the prompt ten times a second, the cursor handling after
  `setText`, and the 80 ms wait between closing the modal and inserting are
  unverified.
- The sidecar starts per recording: about 3 s to load the model (audio is
  buffered, so nothing is lost, but the first words show up late). A warm
  sidecar kept between recordings would remove that.
- Review calls are one per finished sentence while speaking; with window "all"
  the cost grows with the length of the dictation.
- Nemotron has no end-of-utterance signal; sentences are cut by its punctuation.
- Python environments are not updated automatically; to upgrade, delete
  `~/.local/share/opencode-stt/venv-*` and install again from the picker.
- A recording lives in memory only as a pipe buffer; if the engine is stuck the
  PCM queues up in the TUI process (32 KB per second).
- The `prompt` option is read once at server start; edits apply after a plugin reload.
- The `dd` key is implemented as two presses of `d` within 700 ms.
- Linux (PulseAudio, sherpa-onnx) is untested.
- The first review for a session on another provider spends one call with
  `maxTokens: 1` to learn that the provider does not match; after that the pair is
  remembered in `textOnly` until the server restarts.

## Releasing

Published as `@hendrikpeter/opencode-stt` on npm (`package.json` `files` is an allowlist: entries, `src` without
tests, `sidecar/`, `dist/`, `OUTLINE.md`). Releases are signed git tags:

1. `scripts/release.sh <patch|minor|major>` (on `main`, clean, in sync): runs `bun run verify`, bumps `package.json`,
   makes a GPG-signed commit and tag `vX.Y.Z`. It never pushes.
2. `git push --atomic origin main vX.Y.Z` starts `.github/workflows/publish.yml`. Job 1 checks that the tag and its
   commit are signed by the key in the repository variables `RELEASE_GPG_FINGERPRINT` / `RELEASE_GPG_PUBLIC_KEY`, that
   the commit is on `main` and that the version matches the tag. Job 2 (environment `npm-publish`, needs your
   approval) builds and runs `npm stage publish` through npm trusted publishing (OIDC, no token); the staged package
   is approved with 2FA on npmjs.com.
3. Bump the submodule pointer in the opencode config repo.
