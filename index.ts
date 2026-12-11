/**
 * opencode-stt, server part: serves the plugin options to the TUI over RPC and reviews transcripts with a model
 * from the user's own OpenCode providers (src/server/normalizer.ts). Recording and speech-to-text run in the TUI.
 *
 *   { "package": "./configured-plugins/opencode-stt", "options": { "model": "github-copilot/claude-haiku-5.5" } }
 *
 * The normalizer is set up in a try block so a problem with its hooks is logged and the settings still load.
 */
import { Plugin } from "@opencode/plugin";
import { createDictation, type Dictation } from "./src/server/dictation.ts";
import { createNormalizer, type Normalizer } from "./src/server/normalizer.ts";
import { loadPromptFile } from "./src/server/prompt-file.ts";
import { parseOptions } from "./src/shared/options.ts";
import { systemPrompt } from "./src/shared/prompt.ts";
import { Stt } from "./src/rpc.ts";
import { logError } from "./src/system/log.ts";

/** RPC replies and events must be plain JSON: a field set to `undefined` fails the whole call (`rpc.invalid_output`). */
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value ?? {}));

export default Plugin.define({
  id: "opencode-stt",
  async setup(ctx) {
    const options = parseOptions(ctx.options as Record<string, unknown>);

    let normalizer: Normalizer | undefined;
    try {
      normalizer = await createNormalizer(ctx, systemPrompt(loadPromptFile(options.prompt)));
    } catch (error) {
      logError("normalizer could not start", error);
    }

    // The server runs one copy of the plugin per location and a new one on every hot reload, and an RPC call can land in
    // any of them: the one dictation (take, engine, stored state) lives on globalThis and reaches the newest copy's
    // emit, storage and normalizer through `latest`.
    const shared = ((globalThis as any).__opencodeSttServer ??= {}) as {
      dictation?: Dictation;
      latest?: { emit: (event: string, data: Record<string, unknown>) => void; storage: any; normalize: (input: any) => Promise<any> };
    };
    const registration = await ctx.rpc.register(Stt, {
      config: async () => ({ ...options }),
      normalize: async (input: any) => normalizer?.normalize(input) ?? { error: "The normalizer could not start; see the log" },
      state: async (input: any) => json(await dictation().state(input ?? {})),
      start: async (input: any) => json(await dictation().start(input ?? {})),
      audio: async (input: any) => json(await dictation().audio(input ?? {})),
      finish: async (input: any) => json(await dictation().finish(input ?? {})),
      cancel: async (input: any) => json(await dictation().cancel(input ?? {})),
      install: async (input: any) => json(await dictation().install(input ?? {})),
      setSetting: async (input: any) => json(await dictation().setSetting(input ?? {})),
      resetSettings: async () => json(await dictation().resetSettings()),
      removeRecording: async (input: any) => json(await dictation().removeRecording(input ?? {})),
      markInserted: async (input: any) => json(await dictation().markInserted(input ?? {})),
      fail: async (input: any) => json(await dictation().fail(input ?? {})),
      adopt: async (input: any) => json(await dictation().adopt(input ?? {})),
    });
    shared.latest = {
      emit: (event, data) => void registration.events.emit(event as any, json(data) as any).catch(() => {}),
      storage: ctx.storage,
      normalize: async (input) => normalizer?.normalize(input) ?? { error: "The normalizer could not start; see the log" },
    };
    const dictation = (): Dictation =>
      (shared.dictation ??= createDictation({
        options,
        normalize: (input) => shared.latest!.normalize(input),
        storage: { get: (key) => shared.latest!.storage.get(`dictation:${key}`), set: (key, value) => shared.latest!.storage.set(`dictation:${key}`, value) },
        emit: (event, data) => shared.latest?.emit(event, data),
      }));

    return async () => {
      await Promise.allSettled([normalizer?.dispose(), registration.dispose()]);
    };
  },
});
