# opencode-stt

Live speech-to-text for OpenCode V2. Press a key, talk, and your words appear in
the prompt **while you speak**. The speech model runs locally ([NVIDIA
Nemotron](https://huggingface.co/nvidia/nemotron-speech-streaming-en-0.6b), a
streaming model that writes its own punctuation and capitalization), and a model
from your own OpenCode providers can optionally review the sentences as they
finish. Only speech-to-text: there is no text-to-speech.

The speech engine, the review and everything remembered (settings, recordings,
cost) live on the OpenCode server, shared by the terminal UI and the desktop
app. Both the terminal UI and the desktop app record the microphone with `sox` and write into their own prompt. The
review goes through the server half, the same way [auto-mode](../auto-mode/README.md)
calls its reviewer, so it uses whatever providers you have configured (GitHub
Copilot, Anthropic, a local model...) and no extra API key. Only one window records
at a time; a window that stops sending audio is dropped after a few seconds.

Based on [renjfk/opencode-voice](https://github.com/renjfk/opencode-voice)
(MIT): the sox recording and the review prompt come from there. The previous
whisper.cpp version of this plugin is on the `main` branch history.

## At a glance

```
 ctrl+r                                                        ctrl+r again
   │                                                                │
   ▼                                                                ▼
┌─────────┐ raw PCM ┌──────────────────┐ partial text ┌────────────────────────┐
│   sox   │────────▶│ sidecar (Python) │─────────────▶│ your prompt, live      │
│  (mic)  │         │ Nemotron, local  │              └───────────┬────────────┘
└─────────┘         └──────────────────┘                          │ every finished sentence
 level bar in the                                                 ▼
 bottom bar                                              ┌─────────────────┐
                                                         │ review (option) │ rewrites the last
                                                         │ your model      │ N sentences in place
                                                         └─────────────────┘
 On stop the engine flushes its last chunk (nothing is cut off), the review runs
 once more, and the text stays in the prompt for you to edit and send.
```

You never leave the prompt: dictate, edit the text like anything you typed, send.
Nothing pops up for recordings; the sidebar widget shows what is happening.

## Requirements

- OpenCode 2.6.4 or newer (see [Compatibility](#compatibility))
- `sox` on your `PATH`: `brew install sox`
- `uv` (recommended: `brew install uv`) or Python 3.11+. The plugin makes its
  own Python environments; nothing is installed into your system Python
- Apple Silicon for the MLX engine; every other machine uses the sherpa-onnx engine
- Optional, for the review: a model on one of your providers, ideally on the same
  provider as your chat model (see [Cost](#cost))

On Linux, sox records through PulseAudio when `pactl` is available. macOS is
what this plugin is used on, so Linux is untested.

## Compatibility

Version 2.0 needs **OpenCode 2.6.4 or newer**. Check yours with `opencode --version`.

- The server and terminal parts use `@opencode/plugin` 2.6 (`peerDependencies` says `^2.6.4`).
- The desktop part is written for the Rust desktop app (plugin contract 1.22, OpenCode 2.6.x). OpenCode dropped the
  Electron `@opencode/plugin/gui` API in 2.6, and the desktop app no longer loads Electron GUI bundles, so the
  desktop part of version 1.x does nothing there.
- On an older OpenCode, stay on version 1.x (git tag `v1.0.1`, or `@hendrikpeter/opencode-stt@1`).

## Installation

Pick one of the two ways, then add it to `~/.config/opencode/opencode.jsonc` as shown below and restart OpenCode.

### From npm

The package is published as [`@hendrikpeter/opencode-stt`](https://www.npmjs.com/package/@hendrikpeter/opencode-stt)
and ships with the desktop part already built. OpenCode installs npm plugins natively: list the package in the
`plugins` field (see below). To pin a version, use `@hendrikpeter/opencode-stt@x.y.z` as the package name.

### From git (clone or submodule)

```bash
cd ~/.config/opencode
git submodule add https://github.com/HendrikPetertje/opencode-stt.git configured-plugins/opencode-stt
# or, without submodules:
git clone https://github.com/HendrikPetertje/opencode-stt.git configured-plugins/opencode-stt
```

It lives in `configured-plugins/`, not `plugins/`: OpenCode auto-loads every
directory under `plugins/` **without options**, which would give you a second
copy without your settings next to the configured one.

OpenCode loads the TypeScript of the server and terminal parts directly, so they need no build; only the desktop part
does (see [Desktop app](#desktop-app)).

### Options

```jsonc
"plugins": [
  {
    // from git: "./configured-plugins/opencode-stt"
    "package": "@hendrikpeter/opencode-stt",
    "options": {
      "model": "github-copilot/claude-haiku-5.5"
    }
  }
]
```

Both halves load from this one entry (`.` is the server part, `./tui` the TUI
part). Do not also add it to `cli.json`.

`ctrl+r` is OpenCode's default key for renaming a session. Free it in
`~/.config/opencode/cli.json`, or pick another key with `recordKeybind`:

```json
"keybinds": { "session.rename": "none" }
```

Restart OpenCode, open the voice settings (`/stt` or `<leader>v`), press `c`, and
pick a speech model. The plugin offers to install what it needs, see
[Speech models](#speech-models). To run the tests: `bun test` in the plugin folder.

## Usage

| Command | Default key | Does |
|---|---|---|
| `/stt-record` | `ctrl+r` | Start recording. Press again to stop; the text stays in your prompt |
| `/stt-submit` | `<leader>r` | Stop and send straight away, without editing |
| | `enter` | **While recording only:** the same as `/stt-submit` (setting "Enter sends", on by default). Enter is untouched when you are not recording |
| `/stt-stop` | | Cancel the recording and take its text out of the prompt again |
| `/stt` | `<leader>v` | Open the voice modal |

While you speak the text is written into the prompt at the cursor and keeps
growing. Text already in the prompt stays; the transcript goes after it. Recording
needs an open session or the home screen.

**Stopping never cuts off the end.** When you press the key, sox stops, and the
speech engine is fed the last audio plus a little silence until it has said
everything it was going to say. Only then does the recording end. With the
default 560 ms chunks that takes well under a second.

OpenCode has no API for writing into the composer, so the plugin writes into
whichever text input has focus, which is the prompt while you dictate. If you
**edit the prompt while dictating**, the plugin stops touching it (it would
overwrite you), and the finished text is kept in the recording's list, marked
"not inserted": click it to insert it. The same happens if you switch session.

Your `<leader>` is whatever `cli.json` sets (`ctrl+x` by default). Every key can
be changed there by command id: `opencode-stt.record`, `opencode-stt.submit`,
`opencode-stt.open`.

### The review (optional)

Nemotron is good but mishears technical terms ("kubectl", "TypeScript",
"async") and it cannot go back and fix a sentence it already wrote. The review
can: a model from your providers gets the finished sentences and corrects them
in the prompt, using the session title and the earlier sentences as context.

- Whenever a sentence **finishes** (the next word started after a `.`, `?` or
  `!`), the last N sentences are sent for review and the answer replaces them in
  the prompt. The sentence you are still speaking is never sent.
- **Review window** (settings): the last 1, 2, 3 or 4 sentences, or all of the
  text. Sentences before the window are sent as read-only context. Fewer is
  cheaper and leaves older text alone; "all" lets the model fix an earlier
  sentence once later words explain it, at the price of sending the whole
  transcript every time.
- When you stop, the final text gets one more review.
- It tells the model that this is dictation into a software development tool, and
  has a list of common mishearings (`prompt` option to replace it).
- It sees only the transcript and the session title, not your conversation.
- If a review call fails, the text stays as the speech model wrote it, and the
  recording says `raw text`. A failure never loses what you said.

The review is on once a reviewer model is set, and can be turned off in the
settings (or with `"review": false`).

## The sidebar widget

```
● Voice  $0.0031            title with the session's price
● recording 0:07            live row, only while recording or working
✓ 14:03:22 · 0:07           the last 5 recordings, newest first
  success
✗ 14:01:40 · 0:01
  no speech
```

- **Live row.** While you record it shows a blinking red dot, `loading model…`
  until the engine is up (what you say meanwhile is not lost), then `recording`
  and the elapsed time. After you stop it shows a spinner and `finishing…` or
  `reviewing…`. When the recording is done the row collapses and the recording
  appears in the list below.
- **Each recording takes two rows.** Time of day and length on the first. On the
  second: `success`, `raw text` when the review failed, or for a failure the
  short reason (`no speech`, `no audio`, `no model`, `not installed`, `engine
  failed`, `mic error`, `sox missing`...). A text that did not make it into the
  prompt says "not inserted".
- **Click a finished recording** to insert its text into the prompt again.
  Click a failed one to open the modal on it and read the details.
- **Click the title** to open the modal.

There are no notifications for recordings. Everything that happens, including
failures, shows up in this widget.

### The bottom bar

While you record, the far left of OpenCode's bottom bar shows the live volume, as
a bar that only grows to the right, with the time after it. It sits in front of
the current folder and branch (or the `esc interrupt` hint while the agent works).
When the sidebar is hidden, and in a new chat before it has a sidebar, a small
microphone also shows after the other items while idle (grey), and a spinner
while the recording is being finished. Click either to open the modal.

## The modal

Click the widget, or `/stt` / `<leader>v`. It opens on the recordings of the
session: the list on the left, and a preview of the selected one on the right:
the text, and what the speech model wrote when the review changed it. Under the
preview are the buttons, always visible:

| Key | Does |
|---|---|
| `↑` `↓` | Select a recording |
| `a` or `enter` | Insert into the prompt (closes the modal first) |
| `dd` | Remove the recording (press `d` twice) |
| `c` | Switch to the settings, and back |
| `esc` | Close |

Vim motions (`j`, `k`, `g`, `G`, `ctrl+d`, `ctrl+u`) work too. Recordings are
kept per session (the newest 50, in the 200 most recent sessions), also across
restarts.

### Settings (`c`)

| Row | |
|---|---|
| Speech model | Space opens the picker. Models, and the engine they need, that are not installed can be installed from there |
| Language | The spoken language, for the multilingual models. The English ones always use English |
| Chunk size | How much audio the MLX models wait for before showing text: 160, 560 or 1120 ms. Smaller shows text sooner, larger is a bit more accurate. The sherpa models have it built in (pick the 160, 560 or 1120 ms model) |
| Microphone | The input device, or the system default |
| Review with LLM | On: have the reviewer fix the text as you dictate. Off: the speech model's text as is |
| Review window | The last 1, 2, 3 or 4 sentences, or all of the text, per review call |
| Reviewer model | Any model from your providers, like auto-mode's reviewer model |
| Enter sends | While recording, Enter stops and sends the message. Only active while recording |
| Reset to defaults | Forgets every change made here and goes back to the plugin options in `opencode.jsonc` (or the built-in defaults). Shows how many settings differ |
| Open log folder | Opens `~/.local/state/opencode-stt/` |

Keys: `↑` `↓` move, `space`/`enter`/click select, `←` `→` toggle, `c` back to the
recordings. Settings are remembered across sessions and projects. Only what you
change is stored; everything else follows the plugin options, so changing an
option affects every setting you have not touched.

## Desktop app

The plugin has a part for OpenCode Desktop (`gui/plugin.toml`, the `./gui-experimental` export). It records the
microphone with `sox` (see below) and shows the text in the prompt:

- **Pill above the prompt:** **Dictate** starts a recording. While recording it shows the animation and a clock, and a
  click stops it; while the model loads, or the take is finishing or being reviewed, it shows a spinner.
  "recording elsewhere" means another window is recording.
- **Start screen:** a **Dictate** button in the titlebar with a settings gear beside it. There is no prompt to type
  into there, so the text is copied to the clipboard, and the chat you start next shows it in its Voice tab.
- **Header mic:** opens the **Voice** tab in the side region: the session's recordings (click one to expand it, then
  insert, copy or delete) and a **Settings** button.
- **Settings dialog:** a table: speech model (installable), language, chunk size, microphone, Dictate button (show the
  pill above the prompt while idle; it always shows while dictating), start and stop sounds, review on/off, review
  window and reviewer model. Click a row to change it. The settings are shared with the terminal UI, except the
  button and the sounds, which are per app.
- **Keys:** `recordKeybind` starts and stops (default `mod+r` here, `ctrl+r` in the terminal), `keybind` opens the tab, and `/voice` records. The
  `<leader>` forms have no desktop equivalent (give a key chord such as `mod+shift+v` instead).
- **`sox` records, in the window.** The desktop's own microphone API hands over its audio only when a capture ends,
  so the window runs `sox` itself (through the host's Process service, the `process` capability) and pushes the audio
  to the server while you speak, as the terminal does: the text comes in live. Install `sox` (`brew install sox`);
  the app looks in Homebrew's folders and on `PATH`. macOS asks for microphone permission for OpenCode, the
  microphone setting is the one the terminal uses, and a recording is not limited in length.

From npm the bundle is included. From git, build it once (`gui/init.js` is not committed):

```bash
cd ~/.config/opencode/configured-plugins/opencode-stt
bun install && bun run build
```

Then restart OpenCode once so its background service offers the desktop part.

The terminal also has a **Footer mic icon** setting (on by default): a mic at the left of the footer; click to record.

## Speech models

Two engines run the same Nemotron streaming model (the picker groups the models by engine and says what each runs on). Each gets its own Python
environment under `~/.local/share/opencode-stt/` (`venv-mlx`, `venv-sherpa`), made
with `uv` (or `python -m venv`).

| Model | Engine | Size | Notes |
|---|---|---|---|
| Nemotron 3.0 English | MLX, Apple Silicon GPU | 618 MB | **The default on Apple Silicon.** A small quantized build of [nvidia/nemotron-speech-streaming-en-0.6b](https://huggingface.co/nvidia/nemotron-speech-streaming-en-0.6b) ([animaslabs](https://huggingface.co/animaslabs/nemotron-speech-streaming-en-0.6b-mlx-4bit)), about the size GitHub's Copilot app ships |
| Nemotron 3.0 English 8-bit | MLX | 886 MB | Closer to the original ([animaslabs](https://huggingface.co/animaslabs/nemotron-speech-streaming-en-0.6b-mlx-8bit)) |
| Nemotron 3.0 English full precision | MLX | 2.5 GB | NVIDIA's own weights |
| Nemotron 3.5 multilingual | MLX | 756 MB | 40 languages, language setting applies |
| Nemotron 3.5 multilingual bf16 | MLX | 1.3 GB | Full precision of the same |
| Nemotron 3.0 English 160 / 560 / 1120 ms | sherpa-onnx, CPU | 464 MB each | The default elsewhere (560 ms). Works on macOS and Linux |

Why English first: the English model is the one that stays in English for strong
accents, where the multilingual one can drift into another language.

Picking a model that is not installed asks for confirmation, then, in order:
installs the engine's Python environment (`mlx-audio` or `sherpa-onnx`), and
downloads the model: MLX models from Hugging Face into its cache
(`~/.cache/huggingface`), sherpa models from GitHub into `~/.local/share/opencode-stt/models/`
(or `modelsDir`). The row shows `installing …` meanwhile, and the model is
selected when it is done. If your network inspects TLS, make sure `SSL_CERT_FILE`
points at your CA bundle: Python and `uv` read it.

Once installed, everything runs offline.

## Cost

The speech model runs locally and is free. Only the review calls cost money (one
per finished sentence while you speak, plus one when you stop). The widget title
shows the session's price, and the top right of the modal adds the number of
transcripts and tokens.

Like auto-mode, the price depends on the provider:

- **Reviewer on the same provider as your chat model:** the call runs as a
  transient `session.generate` on your session, so tokens and cost are reported.
  Nothing is added to the conversation.
- **Another provider:** the call goes through `generate.text`. It works with any
  configured model but reports no price, so the total gets a trailing `+` and
  the modal says how many calls were unpriced.

The settings view tells you which case you are in. A small, fast model and a
window of 1–2 sentences keep it cheap. Cost is kept per root session (subagents
count towards their parent), stored in OpenCode's plugin storage, and the newest
200 sessions are remembered.

## Options

All optional. The modal's choices override all but the keys and `prompt`.

| Option | Default | |
|---|---|---|
| `model` | none | Reviewer as `provider/model` |
| `review` | `true` once `model` is set | Review while you dictate |
| `reviewWindow` | `2` | Sentences per review call: 1–4, or 0 for all of the text |
| `speechModel` | platform default | Speech model id: `mlx-en-4bit`, `mlx-en-8bit`, `mlx-en`, `mlx-35-8bit`, `mlx-35`, `sherpa-en-160`, `sherpa-en-560`, `sherpa-en-1120` |
| `language` | `en-US` | Locale for the multilingual models, or `auto` |
| `chunkMs` | `560` | MLX look-ahead in ms (80, 160, 560, 1120 for English) |
| `modelsDir` | `~/.local/share/opencode-stt/models` | Where the sherpa models are found and downloaded to |
| `prompt` | built in | Path to a file that replaces the review system prompt |
| `keybind` | `<leader>v` | Open the settings |
| `recordKeybind` | `ctrl+r` | Record / stop |
| `submitKeybind` | `<leader>r` | Stop and send |
| `iconOnly` | `false` | Desktop: the start screen's top bar shows only the icons (the text moves into the tooltip) |
| `enterSends` | `true` | Enter also stops and sends, but only while recording |

## Troubleshooting

- **`not installed` / `no model`:** the selected speech model or its engine is not
  installed. Open the modal, press `c`, pick the model and confirm the install.
- **Install failed:** the toast shows the last line; the full output is in the
  log. Common causes: no `uv` and no Python 3.11+ (`brew install uv`), or a
  network that needs `SSL_CERT_FILE`.
- **`sox missing`:** `brew install sox`.
- **`engine failed`:** the sidecar died or could not load the model; the message
  is the last line it printed. Try reinstalling by picking another model and back.
- **`no audio`:** macOS asks for microphone permission for your terminal the
  first time. Allow it under System Settings, Privacy & Security, Microphone,
  then try again. Test with `sox -d /tmp/t.wav trim 0 3`.
- **Text stops appearing in the prompt:** you edited the prompt while dictating,
  so the plugin stopped touching it. The full text is in the recording's list.
- **`no speech`:** the engine heard nothing. Speak up or check the microphone.
- **Technical words come out wrong:** turn on the review, or use a wider window.
  Nemotron has no way to be told about your vocabulary; hotword boosting exists
  in sherpa-onnx but was not reliable in tests (see OUTLINE.md).
- **Everything shows `+`:** the reviewer is on another provider than your chat
  model. That is only about the price.
- **Errors:** `~/.local/state/opencode-stt/plugin.log` (latest 1000 lines).

## Privacy

Audio never leaves your machine, and **never touches the disk**: sox's samples
go from memory straight into the local speech engine's stdin and are gone. Only
the transcript text (the sentences being reviewed, up to the window) and the
session title go to the reviewer model. Nothing is sent when the review is off.
Downloading an engine or a model is the only network use of the plugin itself.

## Development

`bun install`, then `bun run verify` (typecheck, Biome, tests, desktop build and a dependency check). The file map, the
flows and how releases are made are in [OUTLINE.md](OUTLINE.md), which is written for people (and agents) working on
the plugin.
