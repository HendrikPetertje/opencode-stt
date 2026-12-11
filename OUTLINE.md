# OUTLINE (for AI agents)

Read this before changing the plugin. It explains how the files fit together,
the flows, and the traps. User docs are in `README.md`.

## What it is

An OpenCode **V2** plugin (`@opencode/plugin` 2.3.x) with two halves loaded from
one package (`package.json` `exports`: `.` -> `index.ts`, `./tui` -> `tui.tsx`),
plus a Python **sidecar** (`sidecar/stt_sidecar.py`) that runs the speech model.
Speech-to-text only; there is no text-to-speech.

- **TUI half** (`tui.tsx` -> `src/tui/`): records with `sox`, streams the PCM to
  the sidecar, writes the text it gets back into the prompt *while the user
  speaks*, runs the optional review, keeps the list of recordings, and draws the
  sidebar widget, the bottom-bar recording status and the modal (recordings +
  settings). It gets **no plugin options and no server state**.
- **Server half** (`index.ts` -> `src/server/`): serves the plugin options over
  RPC and reviews a piece of transcript with a model from the user's own
  providers (`normalize`, the RPC name predates the rename to "review"). It is
  the only part that can call models and see prices.
- **Sidecar** (`sidecar/stt_sidecar.py`): stdin = raw 16 kHz mono s16le PCM,
  stdout = JSON lines (`ready`, `partial`, `final`, `error`), see
  `src/shared/sidecar.ts`. Closing stdin is the stop signal: the sidecar feeds
  the model 2 s of silence until everything is flushed, then writes `final`.
  Engines: `sherpa` (sherpa-onnx online transducer, CPU, Nemotron int8 ONNX, the
  chunk size is baked into the model) and `mlx` (mlx-audio streaming session,
  Apple GPU, `transcription_delay_ms` = chunk size, `language` for 3.5).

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
        TUI process (Solid + OpenTUI)                               server process (Bun)
┌───────────────────────────────────────────────────────┐        ┌──────────────────────────────┐
│ commands ─▶ pipeline ─▶ engine/recorder ─▶ sox         │        │ index.ts                     │
│              │   │          │ PCM                      │        │  ├─ config RPC ─▶ Options    │
│              │   │          ▼                          │        │  └─ normalize RPC (= review) │
│              │   └─▶ engine/live ─▶ python sidecar     │        │      │                       │
│              │          ▲  stdin PCM / stdout JSON     │  RPC   │      ▼                       │
│              │          │ partial · final              │        │  normalizer.ts               │
│              ├─▶ hear(): sentences ─▶ committed + tail │        │   ├─ session.generate (+2 hooks) ─▶ provider
│              ├─▶ rpc.normalize(session, model, window) ──────▶ │   └─ generate.text (fallback)│
│              │◀─ { text, usage } ◀─────────────────────────────│                              │
│              ▼                                         │        └──────────────────────────────┘
│  composer.insertIntoComposer ─▶ focused prompt textarea (rewritten with Insertion.replace)
│  state ── durable: settings · cost · recordings   memory: phase · level · ready · busy
│              └──▶ ui: Sidebar · LiveRow · RecordingRow · Modal (recordings | settings)
└───────────────────────────────────────────────────────┘
```

Rules of thumb: only the server half can call models and see prices; only the
TUI half touches the microphone, the sidecar, the files and the prompt;
`src/shared` is pure and used by both; the architecture test
(`src/architecture.test.ts`) keeps it so.

## Layout

```
index.ts          server entry: options, config + normalize RPC, normalizer (in a try block)
tui.tsx           TUI entry: composes src/tui, registers slots, cleanup
sidecar/          stt_sidecar.py: the Python side (no tests; exercised by hand, see Testing)
src/rpc.ts        the RPC contract (Stt: config, normalize)
src/shared/       pure code and types used by both halves
src/system/       Node-only helpers used by both halves: log.ts, paths.ts (stateDir, dataDir, huggingFaceHome)
src/server/       server only: normalizer.ts, prompt-file.ts
src/tui/          TUI only
  state.ts        stores (settings, cost, recordings), meter level, toasts, config loading, ticker
  pipeline.ts     the live flow (see below); install of engines and models; every outcome is a Recording
  composer.ts     inserts text into the focused text input (the prompt); an Insertion can be replaced or removed
  pickers.ts      the selection dialogs behind the settings rows
  commands.ts     the key layer (record, submit, cancel, open)
  actions.ts      the Actions interface the UI uses (open the modal, insert a recording)
  engine/         Node processes and files, no Solid: recorder (sox), live (the sidecar process),
                  runtime (uv/pip installs, model downloads), installed (where things are on disk, no
                  processes), devices, log-folder
  ui/             Solid components only: widgets.tsx (sidebar + live row + footer status + idle icon),
                  recording-row.tsx, modal.tsx (shell), recordings-view.tsx, settings-view.tsx, theme.ts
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
- `system` uses only Node and itself.
- The server half never imports `src/tui`, `tui.tsx`, `.tsx` files or UI packages.
- The TUI half never imports `src/server`, `index.ts` or the server plugin API
  (`@opencode/plugin`, `@opencode/plugin/rpc`). `@opencode/plugin/tui` is fine.
- `engine` has no UI or OpenCode imports and knows only `shared` and `system`.
- `ui` components never import the process code (`recorder`, `live`, `runtime`)
  or `node:child_process`. They may import `engine/installed.ts` (disk checks only).
- `rpc.ts` imports only `@opencode/plugin/rpc`.
- Only the server half and `rpc.ts` use the server plugin API.

New code goes where the rules put it: logic without side effects in `shared`
(with a colocated `*.test.ts`), anything that spawns or reads files in
`engine`/`server`/`system`, anything that draws in `ui`.

## The live flow (`src/tui/pipeline.ts`)

`createPipeline(state)` owns one `Recorder` and one `Take` (the recording in
progress). **Every outcome is a `Recording`** (`shared/recording.ts`) added with
`state.addRecording`: a success has `label` (`success`, or `raw text` when a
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

## The review call (`src/server/normalizer.ts`)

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

`index.ts` sets the normalizer up in a try block: if its hooks fail, the error is
logged, `config` still works, and `normalize` answers
`{ error: "The normalizer could not start; see the log" }`; the TUI then keeps the
speech model's text.

## State and where it lives

| State | Where | Notes |
|---|---|---|
| Plugin options | server (`parseOptions(ctx.options)`) | Reach the TUI through RPC `config`; the TUI keeps them in the memory store as `ui.options` |
| `settings` overrides | TUI `storage.store("settings")` (durable, synced) | Only keys the user changed. `settings()` = `defaults(ui.options)` + overrides. An empty `speechModel` means the platform default (`speechModelId`) |
| Cost per root session | TUI `storage.store("cost")` (durable) | `{ sessions: Record<rootID, CostTotal> }`, least recently used first, pruned to 200. `addCost(id, usage)` = a review call, `addCost(id, "none")` = a transcript |
| Recordings per root session | TUI `storage.store("recordings")` (durable) | newest first, 50 per session, same pruning. Subagent sessions share their parent's list |
| Phase, meter level, spinner frame, sidebar count, `busy`, `ready`, options | TUI `storage.memory("opencode-stt")` | Survives hot reloads, gone when the TUI exits |
| Recorder, `take` | closures in `createPipeline` | |
| Normalizer state | `globalThis.__opencodeStt` | See above |
| Audio | **nowhere** | sox -> memory -> sidecar stdin. Never written to disk |
| Python environments | `~/.local/share/opencode-stt/venv-mlx`, `venv-sherpa` | `dataDir()`; marker `.stt-ready` |
| Models | MLX: `~/.cache/huggingface/hub`; sherpa: `~/.local/share/opencode-stt/models` (or `modelsDir`) | The sidecar runs with `HF_HUB_OFFLINE=1` and gets the snapshot folder |
| Logs | `~/.local/state/opencode-stt/plugin.log` | Latest 1000 lines |

`resetSettings()` empties `overrides`; `changedSettings()` diffs `settings()`
against `defaults(ui.options)`.

Why the TUI owns settings and cost instead of the server (as auto-mode does):
recording, the engines and the pickers are TUI-only, the reviewer model travels in
each `normalize` call, and the durable stores need no RPC round trips.

## TUI <-> server

| Method | Does | Called by |
|---|---|---|
| `config` | the parsed `Options` | `state.loadConfig()` at setup |
| `normalize {sessionID, model, text, context?, title}` | `{ text, usage }` or `{ error }` | `pipeline.review` |

- The TUI does not receive plugin options. `loadConfig` retries with a growing
  delay while the RPC is `rpc.unavailable`, up to 8 times. Until it succeeds the TUI
  runs on `parseOptions(undefined)` defaults.
- RPC calls pass `{ location }` (`state.location()`).
- Cost is charged to the **root** session.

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
podman run --rm -v ~/.config/opencode/configured-plugins/opencode-stt:/app:ro -w /app docker.io/oven/bun:1 bun test
```

The whole folder is mounted (not just `src`) because the architecture test also
reads `index.ts` and `tui.tsx`. Type check in a throwaway container: copy the
plugin, add a `tsconfig.json` (`strict`, `moduleResolution: bundler`,
`allowImportingTsExtensions`, `jsx: preserve`, `jsxImportSource:
@opentui/solid`, `types: ["node", "bun"]`, include `src/**/*.ts(x)` and the two
entries, exclude tests), install `@opencode/plugin@2.3.2 @opentui/core
@opentui/solid solid-js@1.9 typescript @types/node @types/bun` (solid-js **1.9**,
not 2.x) and run `bunx tsc -p .`.

Covered by tests: everything in `src/shared` (sentence logic, models, options,
settings, prompt, protocol, cost), `composer.test.ts` (insert/replace/remove
against a fake text input) and `engine/installed.test.ts` (disk lookups).

**Not** covered: anything that needs a microphone, a real OpenCode, a provider or
the engines: the recorder's sox process, `live.ts`, `runtime.ts`, the pipeline, the
hooks, the Solid components. How the sidecar and its wrappers were checked by
hand (re-do after changing them): feed a PCM file at real-time pace into
`sidecar/stt_sidecar.py` (sherpa in a podman `python:3.12-slim` with
`pip install sherpa-onnx numpy`; MLX in a uv venv with `mlx-audio` on the Mac) and
check partials arrive and `final` comes within a second of closing stdin. A Bun
script that calls `installRuntime`, `modelPath` and `Live` against a temp
`XDG_DATA_HOME` exercised the whole TS side without OpenCode.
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
