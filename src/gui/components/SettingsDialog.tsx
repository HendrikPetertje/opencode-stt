import { createSignal, type JSX, Show } from 'solid-js';
import { LANGUAGES } from '../../shared/languages.ts';
import { CHUNK_CHOICES } from '../../shared/models.ts';
import { REVIEW_WINDOWS } from '../../shared/options.ts';
import { windowLabel } from '../../shared/settings.ts';
import type { Session } from '../state.ts';
import { COLOR } from '../theme.ts';
import type { App } from '../types.ts';

const muted = { color: COLOR.muted } as const;

const Row = (p: { title: string; description?: string; children: JSX.Element }) => (
  <div
    style={{
      display: 'flex',
      gap: '16px',
      'align-items': 'center',
      padding: '8px 0',
      'border-bottom': '1px solid var(--border-weak-base, rgba(128,128,128,.2))',
    }}
  >
    <div style={{ flex: 1, 'min-width': '0' }}>
      <div>{p.title}</div>
      <Show when={p.description}>
        <div style={{ ...muted, 'font-size': '0.85em' }}>{p.description}</div>
      </Show>
    </div>
    <div style={{ 'flex-shrink': 0 }}>{p.children}</div>
  </div>
);

/** The settings dialog: speech model, language, chunk size, microphone, buttons, sounds and the review. */
export const SettingsDialog = (props: { app: App; session: Session; close: () => void }) => {
  const { state, actions } = props.app;
  const { ctx, store, key, rpc, refresh } = state;
  const ui = ctx.ui;
  const current = () => store.states[key(props.session)];
  const [devices, setDevices] = createSignal<{ value: string; label: string }[]>([
    { value: '', label: 'System default' },
  ]);
  void navigator.mediaDevices
    ?.enumerateDevices()
    .then((list) =>
      setDevices([
        { value: '', label: 'System default' },
        ...list
          .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default')
          .map((d) => ({ value: d.deviceId, label: d.label || 'Microphone' })),
      ]),
    )
    .catch(() => {});
  const settings = () => current()?.settings;
  const model = () => current()?.models.find((m) => m.id === current()?.speechModel);

  const pickSpeechModel = async () => {
    const value = await ctx.dialogs.select<string>({
      title: 'Speech model',
      placeholder: 'Search models',
      current: current()?.speechModel,
      options: (current()?.models ?? [])
        .filter((m) => m.supported)
        .map((m) => ({
          title: `${m.label} · ${m.size}`,
          value: m.id,
          description: m.installed ? 'installed' : 'not installed',
          group: m.group,
        })),
    });
    const chosen = current()?.models.find((m) => m.id === value);
    if (!chosen) return;
    if (chosen.installed) actions.set(props.session, 'speechModel', chosen.id);
    else void actions.install(props.session, chosen);
  };
  const pickReviewer = async () => {
    const models = await actions.reviewerModels(props.session);
    const value = await ctx.dialogs.select<string>({
      title: 'Voice reviewer model',
      placeholder: 'Search models',
      current: settings()?.model,
      options: models
        .filter((m) => !m.type || m.type === 'chat' || m.type === 'language')
        .map((m) => ({
          title: m.name ?? m.modelID,
          value: `${m.providerID}/${m.modelID}`,
          description: `${m.providerID}/${m.modelID}`,
          group: m.providerID,
        })),
    });
    if (value) actions.set(props.session, 'model', value);
  };

  return (
    <ui.Dialog
      size="large"
      title="Voice settings"
      description={current()?.busy ? `Installing ${current()?.busy}…` : undefined}
      footer={
        <div style={{ display: 'flex', gap: '8px', 'justify-content': 'flex-end', width: '100%' }}>
          <ui.Button
            variant="ghost"
            size="normal"
            disabled={!(current()?.changed.length ?? 0)}
            onClick={async () => {
              await rpc().resetSettings({});
              void refresh(props.session);
            }}
          >
            reset to defaults
          </ui.Button>
          <ui.Button variant="contrast" size="normal" onClick={props.close}>
            done
          </ui.Button>
        </div>
      }
    >
      <Show when={settings()} fallback={<div style={muted}>Loading…</div>}>
        {(values) => (
          <div style={{ 'max-height': '60vh', 'overflow-y': 'auto' }}>
            <Row title="Speech model" description="Models that aren't installed yet can be installed from the picker.">
              <ui.Button
                variant="neutral"
                size="normal"
                busy={!!current()?.busy}
                onClick={() => void pickSpeechModel()}
              >
                {model()?.label ?? current()?.speechModel ?? 'pick'}
              </ui.Button>
            </Row>
            <Row title="Language" description="Only the multilingual models use it.">
              <ui.Select
                label="Language"
                options={Object.entries(LANGUAGES).map(([value, label]) => ({ value, label }))}
                value={values().language}
                onChange={(value) => actions.set(props.session, 'language', value)}
              />
            </Row>
            <Row title="Chunk size" description="MLX models: smaller shows text sooner, larger is a bit more accurate.">
              <ui.Select
                label="Chunk size"
                options={CHUNK_CHOICES.map((ms) => ({ value: String(ms), label: `${ms} ms` }))}
                value={String(values().chunkMs)}
                onChange={(value) => actions.set(props.session, 'chunkMs', Number(value))}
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
            <Row
              title="Dictate button"
              description="Show the Dictate button above the prompt while not recording. It always shows while dictating."
            >
              <ui.Switch
                label="Dictate button"
                hideLabel
                checked={!ctx.stores.prefs.value.hideIdle}
                onChange={(value) => ctx.stores.prefs.update((d) => void (d.hideIdle = !value))}
              />
            </Row>
            <Row title="Start and stop sounds" description="A short chime when a recording starts and when it stops.">
              <ui.Switch
                label="Start and stop sounds"
                hideLabel
                checked={ctx.stores.prefs.value.chime !== false}
                onChange={(value) => ctx.stores.prefs.update((d) => void (d.chime = value))}
              />
            </Row>
            <Row
              title="Review with LLM"
              description="Fixes mis-heard words, software terms and punctuation as you dictate, and once more when you stop."
            >
              <ui.Switch
                label="Review with LLM"
                hideLabel
                checked={values().review}
                onChange={(value) => actions.set(props.session, 'review', value)}
              />
            </Row>
            <Row
              title="Review window"
              description="How many of the latest sentences the reviewer sees and may rewrite per call."
            >
              <ui.Select
                label="Review window"
                options={REVIEW_WINDOWS.map((w) => ({ value: String(w), label: windowLabel(w) }))}
                value={String(values().reviewWindow)}
                onChange={(value) => actions.set(props.session, 'reviewWindow', Number(value))}
              />
            </Row>
            <Row
              title="Reviewer model"
              description="Same provider as your chat model: priced. Other provider: works, but unpriced."
            >
              <ui.Button variant="neutral" size="normal" onClick={() => void pickReviewer()}>
                {values().model || 'pick a model'}
              </ui.Button>
            </Row>
          </div>
        )}
      </Show>
    </ui.Dialog>
  );
};
