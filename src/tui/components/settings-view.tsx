/** The settings: pick and save the speech model and the reviewer, toggle the review, reset. */
import { usePlugin } from '@opencode/plugin/tui';
import { type RGBA, type ScrollBoxRenderable, TextAttributes } from '@opentui/core';
import { createSignal, Show } from 'solid-js';
import { LANGUAGES } from '../../shared/languages.ts';
import { ACTIONS, PICKERS, ROWS, type RowKey, toggle, windowLabel } from '../../shared/settings.ts';
import { missingTool } from '../../utils/devices.ts';
import { logFolderLabel, openLogFolder } from '../../utils/log-folder.ts';
import type { Pickers } from '../pickers.ts';
import type { State } from '../state.ts';
import { COLOR, ICON } from '../theme.ts';

export interface SettingsViewProps {
  state: State;
  pickers: Pickers;
  /** Reopens the modal on the settings after a picker dialog closed. */
  reopen: () => void;
}

/** Reviews are only priced when the reviewer is on the chat model's provider. */
function ModelMatch(props: { state: State }) {
  const message = () => {
    const { settings, context } = props.state;
    const current = context.ui.model.current();
    const reviewer = settings().model;
    const provider = reviewer.split('/')[0];
    if (!settings().review)
      return { color: COLOR.muted, text: 'Review is off: the text goes in as the speech model wrote it.' };
    if (!reviewer) return { color: COLOR.love, text: 'No reviewer model: press space on Reviewer model to pick one.' };
    if (!current)
      return { color: COLOR.muted, text: 'Keep the reviewer on the same provider as your chat model to get a price.' };
    if (current.providerID === provider) {
      return {
        color: COLOR.muted,
        text: `Reviewer and chat model (${current.providerID}/${current.modelID}) share a provider: reviews are priced.`,
      };
    }
    return {
      color: COLOR.gold,
      text: `Reviewer (${provider}) and chat model (${current.providerID}) are on different providers: it works, but the cost shows as unpriced (+).`,
    };
  };
  return <text fg={message().color}>{message().text}</text>;
}

export function SettingsView(props: SettingsViewProps) {
  const ctx = usePlugin();
  const { state } = props;
  const { ui, settings, save } = state;
  const [row, setRow] = createSignal(0);
  let scroll: ScrollBoxRenderable | undefined;

  const flip = (key: RowKey, input: 'toggle' | 'left' | 'right') => {
    if (key === 'review' || key === 'enterSends' || key === 'footerIcon')
      save(key, toggle(settings(), key, input)[key]);
  };
  const move = (delta: number) => {
    const next = Math.max(0, Math.min(ROWS.length - 1, row() + delta));
    setRow(next);
    scroll?.scrollTo(Math.max(0, next - 3));
  };
  const sideways = (step: -1 | 1) => {
    const current = ROWS[row()];
    if (!PICKERS.has(current.key) && !ACTIONS.has(current.key)) flip(current.key, step < 0 ? 'left' : 'right');
  };
  const reset = () => {
    const count = state.changedSettings().length;
    state.resetSettings();
    state.toast(
      count === 0 ? 'Nothing to reset: already on the defaults' : 'Settings reset to the plugin options',
      count === 0 ? 'info' : 'success',
    );
  };
  /** space, enter or a click on a row: reset, open its picker, or toggle it. */
  const activate = (index: number) => {
    const current = ROWS[index];
    if (!current) return;
    setRow(index);
    const pick = props.pickers[current.key];
    if (ACTIONS.has(current.key)) reset();
    else if (pick) void pick(props.reopen);
    else flip(current.key, 'toggle');
  };

  ctx.keymap.layer(() => ({
    mode: 'global',
    priority: 10,
    commands: [
      { bind: 'j', run: () => move(1) },
      { bind: 'k', run: () => move(-1) },
      { bind: 'down', run: () => move(1) },
      { bind: 'up', run: () => move(-1) },
      { bind: 'g', run: () => move(-100) },
      { bind: 'shift+g', run: () => move(100) },
      { bind: 'h', run: () => sideways(-1) },
      { bind: 'l', run: () => sideways(1) },
      { bind: 'left', run: () => sideways(-1) },
      { bind: 'right', run: () => sideways(1) },
      { bind: 'space', run: () => activate(row()) },
      { bind: 'return', run: () => activate(row()) },
    ],
  }));

  const display = (key: RowKey): { text: string; color: RGBA | string } => {
    const current = settings();
    switch (key) {
      case 'speechModel': {
        if (ui.busy) return { text: `installing ${ui.busy}…`, color: COLOR.gold };
        const model = state.models().find((item) => item.id === state.speechModel());
        const installed = model?.installed ?? false;
        return {
          text: `${model?.label ?? state.speechModel()}${installed ? '' : ' (not installed)'}`,
          color: installed ? COLOR.foam : COLOR.love,
        };
      }
      case 'language':
        return { text: LANGUAGES[current.language] ?? current.language, color: COLOR.gold };
      case 'chunkMs':
        return { text: `${current.chunkMs} ms`, color: COLOR.gold };
      case 'mic':
        return { text: current.mic || 'system default', color: current.mic ? COLOR.gold : COLOR.muted };
      case 'model':
        return { text: current.model || 'not set', color: current.model ? COLOR.gold : COLOR.love };
      case 'review':
        return { text: current.review ? 'on' : 'off', color: current.review ? COLOR.foam : COLOR.muted };
      case 'enterSends':
        return { text: current.enterSends ? 'on' : 'off', color: current.enterSends ? COLOR.foam : COLOR.muted };
      case 'footerIcon':
        return { text: current.footerIcon ? 'on' : 'off', color: current.footerIcon ? COLOR.foam : COLOR.muted };
      case 'reviewWindow':
        return { text: windowLabel(current.reviewWindow), color: current.review ? COLOR.gold : COLOR.muted };
      case 'reset': {
        const count = state.changedSettings().length;
        return {
          text: count === 0 ? 'nothing changed' : `${count} changed from the defaults`,
          color: count === 0 ? COLOR.muted : COLOR.gold,
        };
      }
    }
  };

  return (
    <scrollbox ref={(el: ScrollBoxRenderable) => (scroll = el)} flexGrow={1} flexBasis={0} minHeight={0}>
      {ROWS.map((setting, index) => (
        <box
          flexDirection="row"
          flexShrink={0}
          gap={1}
          backgroundColor={index === row() ? COLOR.surface : undefined}
          onMouseUp={() => activate(index)}
        >
          <text fg={COLOR.iris}>{ICON[setting.icon]}</text>
          <text fg={ctx.theme.text.base} width={22}>
            {setting.label}
          </text>
          <text fg={display(setting.key).color} attributes={TextAttributes.BOLD}>
            {display(setting.key).text}
          </text>
        </box>
      ))}
      <box flexDirection="row" flexShrink={0} gap={1} onMouseUp={openLogFolder}>
        <text fg={COLOR.iris}>{ICON.logs}</text>
        <text fg={ctx.theme.text.base} width={22}>
          Open log folder
        </text>
        <text fg={COLOR.iris} attributes={TextAttributes.BOLD}>
          {logFolderLabel()}
        </text>
      </box>
      <box height={1} flexShrink={0} />
      <text fg={COLOR.muted}>{ROWS[row()]?.description ?? ''}</text>
      <box height={1} flexShrink={0} />
      <ModelMatch state={state} />
      <Show when={missingTool()}>{(missing) => <text fg={COLOR.love}>{missing().detail}</text>}</Show>
      <text fg={COLOR.muted}>Settings are remembered across sessions and projects.</text>
    </scrollbox>
  );
}
