import ui from '@opencode/ui';
import { clip, clock, costLine, timeOfDay } from '../shared/format.ts';
import type { Recording } from '../shared/recording.ts';
import { joinPrompt } from '../shared/text.ts';
import type { App, SessionRef } from './state.ts';
import { TONE } from './theme.ts';

export const PANEL_ID = 'voice';

/** The Voice tab in the side region: the recordings of the session, each openable, and a settings button. */
export function createPanel(app: App, openSettings: () => void) {
  const Composer = app.ctx.GetService('Composer');
  const System = app.ctx.GetService('System');
  const expanded: Record<string, string | undefined> = {};

  const toggle = (session: SessionRef | undefined, id: string) => {
    expanded[app.key(session)] = expanded[app.key(session)] === id ? undefined : id;
    app.redraw();
  };
  const insert = (session: SessionRef | undefined, item: Recording) => {
    if (!Composer.Active() || !item.text) return app.toast('Open a session first', 'error');
    Composer.InsertText(joinPrompt(Composer.Text(), item.text));
    Composer.Focus();
    void app.rpc('markInserted', { sessionID: session?.id, id: item.id });
  };

  const row = (session: SessionRef | undefined, item: Recording, index: number, open: boolean): UiNode => {
    const line = ui.frame(
      {
        direction: 'row',
        key: `rec-${item.id}`,
        px: 8,
        py: 10,
        gap: 8,
        align: 'center',
        hover: 'surface-hover',
        onPress: () => toggle(session, item.id),
      },
      [
        ui.text(item.ok ? '✓' : '✗', { color: item.ok ? TONE.ok : TONE.bad }),
        ui.text(timeOfDay(item.at), { color: TONE.muted, noWrap: true }),
        ui.text(item.ok ? clip(item.text ?? '', 80) : item.label, {
          truncate: true,
          noWrap: true,
          grow: 1,
          shrink: true,
          minW: 0,
        }),
        ui.text(clock(item.durationMs), { color: TONE.muted, noWrap: true }),
      ],
    );
    const border: UiFrameProps = { border: 'border-weak', borderSides: [index === 0 ? 0 : 1, 0, 0, 0] };
    if (!open) return ui.frame({ direction: 'col', key: item.id, ...border }, [line]);
    return ui.frame({ direction: 'col', key: item.id, fill: 'surface-1', pb: 8, ...border }, [
      line,
      ui.col({ w: 'full', px: 8, pl: 26, gap: 6 }, [
        ui.text(item.ok ? (item.text ?? '') : (item.detail ?? ''), { wrap: true, w: 'full', selectable: true }),
        ...(item.raw
          ? [ui.text(`speech model: ${item.raw}`, { color: TONE.muted, size: 12, wrap: true, w: 'full' })]
          : []),
        ui.row({ gap: 6, wrap: true }, [
          ...(item.ok
            ? [
                ui.button({
                  key: `ins-${item.id}`,
                  text: 'Insert',
                  size: 'small',
                  variant: 'contrast',
                  onPress: () => insert(session, item),
                }),
                ui.button({
                  key: `copy-${item.id}`,
                  text: 'Copy',
                  size: 'small',
                  variant: 'ghost',
                  onPress: () => System.CopyText(item.text ?? ''),
                }),
              ]
            : []),
          ui.button({
            key: `del-${item.id}`,
            text: 'Delete',
            size: 'small',
            variant: 'ghost',
            onPress: () => void app.rpc('removeRecording', { sessionID: session?.id, id: item.id }),
          }),
        ]),
      ]),
    ]);
  };

  const render = (view: View, props: PanelProps) => {
    const session: SessionRef = { id: props.sessionId, directory: props.directory };
    app.ensure(session);
    return view.Memo('panel', `${app.version()}:${expanded[app.key(session)]}`, () => {
      const current = app.state(session);
      const rows = current?.recordings ?? [];
      const open = expanded[app.key(session)];
      return ui.col({ w: 'full', h: 'full', minH: 0 }, [
        ui.col({ px: 8, pt: 6, pb: 8, gap: 2 }, [
          ui.text('Voice', { weight: 'bold', size: 18 }),
          ui.text(costLine(current?.cost), { color: TONE.muted, size: 12, wrap: true }),
        ]),
        ui.col({ grow: 1, minH: 0, scrollY: true, px: 8, pb: 12 }, [
          rows.length === 0
            ? ui.text('No recordings in this session yet.', { color: TONE.muted })
            : ui.frame(
                { direction: 'col', border: 'border-weak', radius: 6, clip: true },
                rows.map((item, index) => row(session, item, index, item.id === open)),
              ),
        ]),
        ui.frame(
          { direction: 'row', px: 8, py: 6, gap: 4, align: 'center', border: 'border-weak', borderSides: [1, 0, 0, 0] },
          [
            ui.spacer({ grow: 1 }),
            ui.button({
              key: 'stt-settings',
              icon: 'settings-gear',
              text: 'Settings',
              size: 'small',
              variant: 'ghost',
              onPress: openSettings,
            }),
          ],
        ),
      ]);
    });
  };

  return { render };
}
