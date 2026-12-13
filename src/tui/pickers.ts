import { LANGUAGES } from '../shared/languages.ts';
import { CHUNK_CHOICES } from '../shared/models.ts';
import { REVIEW_WINDOWS } from '../shared/options.ts';
import { type RowKey, windowLabel } from '../shared/settings.ts';
import { detectBackend, listInputDevices } from '../utils/devices.ts';
import type { State } from './state.ts';

export type Picker = (done: () => void) => Promise<void>;
export type Pickers = Partial<Record<RowKey, Picker>>;

export function createPickers(state: State, install: (id: string) => Promise<void>): Pickers {
  const { context, settings, save } = state;

  /** The dialog's width is a presentation option of the active dialog, set right after the picker was shown. */
  const widen = () => {
    const set = () => {
      try {
        context.ui.dialog.set({ size: 'xlarge' });
      } catch {}
    };
    set();
    setTimeout(set, 0);
  };

  const speechModel: Picker = async (done) => {
    const picked = context.ui.dialog.select<string>({
      title: 'Speech model',
      placeholder: 'Search models',
      current: state.speechModel(),
      options: state
        .models()
        .filter((model) => model.supported)
        .map((model) => ({
          title: `${model.label} · ${model.size}`,
          value: model.id,
          description: model.installed ? 'installed' : 'not installed',
          category: model.group,
        })),
    });
    widen();
    const value = await picked;
    const model = state.models().find((item) => item.id === value);
    if (model?.installed) {
      save('speechModel', model.id);
    } else if (model) {
      const steps = [
        model.runtimeInstalled
          ? undefined
          : `${model.blurb} It is installed in its own Python environment (needs uv or Python 3.11+).`,
        model.installed ? undefined : `Then the model (${model.size}) is downloaded into ${model.folder}.`,
      ].filter(Boolean);
      const ok = await context.ui.dialog.confirm({
        title: `Install ${model.label}?`,
        message: steps.join(' '),
        label: { confirm: 'Install' },
      });
      if (ok) void install(model.id);
    }
    done();
  };

  const language: Picker = async (done) => {
    const value = await context.ui.dialog.select<string>({
      title: 'Spoken language (multilingual models)',
      current: settings().language,
      options: Object.entries(LANGUAGES).map(([code, label]) => ({ title: label, value: code, description: code })),
    });
    if (value) save('language', value);
    done();
  };

  const chunk: Picker = async (done) => {
    const value = await context.ui.dialog.select<number>({
      title: 'Chunk size (MLX models)',
      current: settings().chunkMs,
      options: CHUNK_CHOICES.map((ms) => ({
        title: `${ms} ms`,
        value: ms,
        description:
          ms === CHUNK_CHOICES[0]
            ? 'text appears fastest'
            : ms === CHUNK_CHOICES[CHUNK_CHOICES.length - 1]
              ? 'most accurate'
              : 'a good balance',
      })),
    });
    if (value) save('chunkMs', value);
    done();
  };

  const reviewWindow: Picker = async (done) => {
    const value = await context.ui.dialog.select<number>({
      title: 'Review window',
      current: settings().reviewWindow,
      options: REVIEW_WINDOWS.map((window) => ({
        title: windowLabel(window),
        value: window,
        description:
          window === 0
            ? 'the reviewer sees and may rewrite everything, every time'
            : 'earlier sentences are context only, and stay as they are',
      })),
    });
    if (value !== undefined) save('reviewWindow', value);
    done();
  };

  const mic: Picker = async (done) => {
    const value = await context.ui.dialog.select<string>({
      title: 'Microphone',
      current: settings().mic,
      options: [
        { title: 'System default', value: '' },
        ...listInputDevices(detectBackend()).map((device) => ({ title: device.label, value: device.name })),
      ],
    });
    if (value !== undefined) save('mic', value);
    done();
  };

  const reviewer: Picker = async (done) => {
    let models = context.data.location.model.list() ?? [];
    if (models.length === 0) {
      await context.data.location.model.sync().catch(() => {});
      models = context.data.location.model.list() ?? [];
    }
    const value = await context.ui.dialog.select<string>({
      title: 'Voice reviewer model',
      placeholder: 'Search models',
      current: settings().model,
      options: models
        .filter((model) => !model.type || model.type === 'chat' || model.type === 'language')
        .map((model) => ({
          title: model.name ?? model.modelID,
          value: `${model.providerID}/${model.modelID}`,
          description: `${model.providerID}/${model.modelID}`,
          category: model.providerID,
        })),
    });
    if (value) save('model', value);
    done();
  };

  return { speechModel, language, chunkMs: chunk, mic, reviewWindow, model: reviewer };
}
