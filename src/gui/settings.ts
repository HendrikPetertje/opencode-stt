import ui from '@opencode/ui';
import type { ModelInfo } from '../shared/dictation.ts';
import { installReply } from '../shared/dictation.ts';
import { LANGUAGES } from '../shared/languages.ts';
import { CHUNK_CHOICES } from '../shared/models.ts';
import { REVIEW_WINDOWS } from '../shared/options.ts';
import type { Settings } from '../shared/settings.ts';
import { windowLabel } from '../shared/settings.ts';
import { createConfigFile } from './config-file.ts';
import { type App, errorText, RPC_ID } from './state.ts';
import { heading, type RowSpec, table } from './table.ts';
import { TONE } from './theme.ts';

export const SETTINGS_ID = 'settings';

/** The settings dialog: speech model, language, chunk size, microphone, the pill, sounds and the review. */
export function createSettings(app: App) {
  const Dialog = app.ctx.GetService('Dialog');
  const Menu = app.ctx.GetService('Menu');
  const Audio = app.ctx.GetService('Audio');
  const Models = app.ctx.GetService('Models');
  const Toast = app.ctx.GetService('Toast');
  let devices: { raw: string; name: string }[] = [];

  const state = () => app.state(app.routed()) ?? app.live();
  const settings = () => state()?.settings;

  /** Host dialogs (select, confirm) may close this one: bring it back. */
  const over = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } finally {
      if (!Dialog.IsOpen(SETTINGS_ID)) Dialog.Open(SETTINGS_ID);
    }
  };
  const configFile = createConfigFile(app.ctx, RPC_ID, over);
  const menu = async (anchorKey: string, items: MenuEntry[]) =>
    Menu.OpenAsync({ anchorKey, side: 'bottom', align: 'end', items });

  const set = (name: keyof Settings, value: unknown) =>
    void app
      .rpc('setSetting', { key: name, value })
      .then(() => app.refresh(app.routed()))
      .catch((error: unknown) => app.toast("Couldn't save", 'error', errorText(error)));

  const install = async (model: ModelInfo) => {
    const steps = [
      model.runtimeInstalled
        ? ''
        : `${model.blurb} It is installed in its own Python environment (needs uv or Python 3.11+).`,
      model.installed ? '' : `Then the model (${model.size}) is downloaded into ${model.folder}.`,
    ]
      .filter(Boolean)
      .join(' ');
    const ok = await over(() =>
      Dialog.ConfirmAsync({ title: `Install ${model.label}?`, body: steps, confirmLabel: 'Install' }),
    );
    if (!ok) return;
    const loading = Toast.Show({ variant: 'loading', title: `Installing ${model.label}…`, persistent: true });
    try {
      const reply = installReply(await app.rpc('install', { id: model.id }));
      loading.Dismiss();
      if (reply.ok) app.toast(`${model.label} is ready and selected`, 'success');
      else app.toast('Install failed', 'error', reply.error ?? '');
    } catch (error) {
      loading.Dismiss();
      app.toast('Install failed', 'error', errorText(error));
    }
    void app.refresh(app.routed());
  };

  const pickSpeechModel = async () => {
    const current = state();
    const value = await over(() =>
      Dialog.SelectAsync({
        title: 'Speech model',
        placeholder: 'Search models',
        value: current?.speechModel,
        options: (current?.models ?? [])
          .filter((m) => m.supported)
          .map((m) => ({
            value: m.id,
            label: `${m.label} · ${m.size}`,
            description: m.installed ? 'installed' : 'not installed',
            group: m.group,
          })),
      }),
    );
    const chosen = current?.models.find((m) => m.id === value);
    if (!chosen) return;
    if (chosen.installed) set('speechModel', chosen.id);
    else await install(chosen);
  };
  const pickReviewer = async () => {
    const value = await over(() =>
      Dialog.SelectAsync({
        title: 'Voice reviewer model',
        placeholder: 'Search models',
        value: settings()?.model,
        options: Models.List().map((m) => ({
          value: `${m.providerId}/${m.modelId}`,
          label: m.name,
          description: `${m.providerId}/${m.modelId}`,
          group: m.providerName ?? m.providerId,
        })),
      }),
    );
    if (value) set('model', value);
  };
  const pickLanguage = async () => {
    const value = await over(() =>
      Dialog.SelectAsync({
        title: 'Language',
        placeholder: 'Search languages',
        value: settings()?.language,
        options: Object.entries(LANGUAGES).map(([id, label]) => ({ value: id, label })),
      }),
    );
    if (value) set('language', value);
  };
  const pickMicrophone = async () => {
    const value = await over(() =>
      Dialog.SelectAsync({
        title: 'Microphone',
        value: settings()?.mic ?? '',
        options: [{ value: '', label: 'System default' }, ...devices.map((d) => ({ value: d.raw, label: d.name }))],
      }),
    );
    if (value !== null && value !== undefined) set('mic', value);
  };
  const pickChunk = async () => {
    const picked = await menu(
      'stt-chunkMs',
      CHUNK_CHOICES.map((ms) => ({ id: String(ms), title: `${ms} ms`, checked: ms === settings()?.chunkMs })),
    );
    if (picked) set('chunkMs', Number(picked));
  };
  const pickWindow = async () => {
    const picked = await menu(
      'stt-reviewWindow',
      REVIEW_WINDOWS.map((w) => ({ id: String(w), title: windowLabel(w), checked: w === settings()?.reviewWindow })),
    );
    if (picked) set('reviewWindow', Number(picked));
  };

  const open = () => {
    void app.refresh(app.routed());
    Dialog.Open(SETTINGS_ID);
    app.redraw();
    void Audio.ListInputDevicesAsync()
      .then((list) => {
        devices = list.map((d) => ({ raw: d.name, name: d.isDefault ? `${d.name} (default)` : d.name }));
        app.redraw();
      })
      .catch(() => {});
  };

  const onOff = (on: boolean): Pick<RowSpec, 'value' | 'valueColor'> => ({
    value: on ? 'ON' : 'OFF',
    valueColor: on ? TONE.ok : TONE.muted,
  });
  const arrow = (text: string): Pick<RowSpec, 'value' | 'valueColor'> => ({ value: text, valueColor: undefined });

  const rows = (values: Settings): RowSpec[] => {
    const current = state();
    const prefs = app.prefs();
    const model = current?.models.find((m) => m.id === current.speechModel);
    const mic = values.mic ? (devices.find((d) => d.raw === values.mic)?.name ?? values.mic) : undefined;
    return [
      {
        key: 'stt-speechModel',
        title: 'Speech model',
        description: "Models that aren't installed yet can be installed from the picker.",
        ...arrow(model?.label ?? current?.speechModel ?? 'pick'),
        onPress: () => void pickSpeechModel(),
      },
      {
        key: 'stt-language',
        title: 'Language',
        description: 'Only the multilingual models use it.',
        ...arrow(LANGUAGES[values.language] ?? values.language),
        onPress: () => void pickLanguage(),
      },
      {
        key: 'stt-chunkMs',
        title: 'Chunk size',
        description: 'MLX models: smaller shows text sooner, larger is a bit more accurate.',
        ...arrow(`${values.chunkMs} ms`),
        onPress: () => void pickChunk(),
      },
      {
        key: 'stt-mic',
        title: 'Microphone',
        description: 'The input device this window records from.',
        ...arrow(mic ?? 'System default'),
        onPress: () => void pickMicrophone(),
      },
      {
        key: 'stt-pill',
        title: 'Dictate button',
        description: 'Show the Dictate button above the prompt while not recording. It always shows while dictating.',
        ...onOff(!prefs.hideIdle),
        onPress: () => app.setPref('hideIdle', !prefs.hideIdle),
      },
      {
        key: 'stt-chime',
        title: 'Start and stop sounds',
        description: 'A short chime when a recording starts and when it stops.',
        ...onOff(prefs.chime),
        onPress: () => app.setPref('chime', !prefs.chime),
      },
      {
        key: 'stt-review',
        title: 'Review with LLM',
        description:
          'Fixes mis-heard words, software terms and punctuation as you dictate, and once more when you stop.',
        ...onOff(values.review),
        onPress: () => set('review', !values.review),
      },
      {
        key: 'stt-reviewWindow',
        title: 'Review window',
        description: 'How many of the latest sentences the reviewer sees and may rewrite per call.',
        ...arrow(windowLabel(values.reviewWindow)),
        onPress: () => void pickWindow(),
      },
      {
        key: 'stt-model',
        title: 'Reviewer model',
        description: 'Same provider as your chat model: priced. Other provider: works, but unpriced.',
        ...arrow(values.model || 'pick a model'),
        onPress: () => void pickReviewer(),
      },
    ];
  };

  const render = (view: View) => {
    app.ensure(app.routed());
    return view.Memo('settings', `${app.version()}:${devices.length}`, () => {
      const current = state();
      const values = settings();
      return ui.col({ w: 'full', h: 'full', minH: 0 }, [
        ui.col({ px: 8, pt: 6, pb: 8 }, [
          heading('Voice settings', current?.busy ? `Installing ${current.busy}…` : undefined),
        ]),
        ui.col({ grow: 1, minH: 0, scrollY: true, px: 8, py: 12, gap: 6 }, [
          values ? table(rows(values)) : ui.text('Loading…', { color: TONE.muted }),
        ]),
        ui.frame(
          { direction: 'row', px: 8, py: 6, gap: 4, align: 'center', border: 'border-weak', borderSides: [1, 0, 0, 0] },
          [
            ui.button({
              key: 'stt-config',
              icon: 'edit',
              text: 'opencode.jsonc',
              size: 'small',
              variant: 'ghost',
              help: 'Open opencode.jsonc, where the plugin options are',
              onPress: () => void configFile.open(app.routed()),
            }),
            ui.spacer({ grow: 1 }),
            ui.button({
              key: 'stt-reset',
              text: 'Reset to defaults',
              size: 'small',
              variant: 'ghost',
              disabled: !(current?.changed.length ?? 0),
              onPress: () => void app.rpc('resetSettings', {}).then(() => app.refresh(app.routed())),
            }),
            ui.button({
              key: 'stt-done',
              text: 'Done',
              size: 'small',
              variant: 'contrast',
              onPress: () => Dialog.Close(),
            }),
          ],
        ),
      ]);
    });
  };

  return { open, render };
}
