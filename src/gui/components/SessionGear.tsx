import { createSignal, onCleanup, Show } from 'solid-js';
import type { App } from '../types.ts';

/**
 * In a chat the Dictate button is the host's own pill (a ComposerPill holds no second icon and has no hover), so the
 * gear is the window's: placed beside the pill's DOM button (found by its aria-label) and shown while the pointer is
 * near it. The extra reach is to the top and the right only, since the pill lines up with the prompt.
 *
 * It depends on the host's pill markup: re-check after OpenCode upgrades, and change the pill's idle `title` only
 * together with the `aria-label` matched here.
 */
const PILL_SELECTOR = '[data-component="session-plugin-pills"] [data-slot="session-plugin-pill"]';

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export const SessionGear = (props: { app: App }) => {
  const { state, openSettings } = props.app;
  const { ctx, store, key, live } = state;
  const ui = ctx.ui;
  const [box, setBox] = createSignal<Box | undefined>();
  const [near, setNear] = createSignal(false);
  const phase = () => (store.states[key(ctx.sessions.current())] ?? live())?.phase ?? 'idle';
  const measure = () => {
    const el = Array.from(document.querySelectorAll(PILL_SELECTOR)).find(
      (e) => e.getAttribute('aria-label') === 'Start dictating' && e.getBoundingClientRect().width > 0,
    );
    const r = el?.getBoundingClientRect();
    const next = r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : undefined;
    const old = box();
    if (
      !!next !== !!old ||
      (next &&
        old &&
        (next.left !== old.left || next.right !== old.right || next.top !== old.top || next.bottom !== old.bottom))
    )
      setBox(next);
    return next;
  };
  const move = (event: MouseEvent) => {
    const r = measure();
    setNear(
      !!r &&
        event.clientX >= r.left &&
        event.clientX <= r.right + 76 &&
        event.clientY >= r.top - 16 &&
        event.clientY <= r.bottom,
    );
  };
  const leave = () => setNear(false);
  window.addEventListener('mousemove', move);
  document.addEventListener('mouseleave', leave);
  const timer = setInterval(measure, 300);
  onCleanup(() => {
    window.removeEventListener('mousemove', move);
    document.removeEventListener('mouseleave', leave);
    clearInterval(timer);
  });
  const shown = () => near() && phase() === 'idle' && !!box();
  return (
    <Show when={ctx.sessions.current()}>
      <div
        style={{
          position: 'fixed',
          'z-index': 20,
          left: `${(box()?.right ?? 0) + 8}px`,
          top: `${((box()?.top ?? 0) + (box()?.bottom ?? 0)) / 2}px`,
          opacity: shown() ? 1 : 0,
          transform: `translate(${shown() ? '0' : '-8px'}, -50%)`,
          'pointer-events': shown() ? 'auto' : 'none',
          transition: 'opacity 160ms ease, transform 160ms ease',
        }}
      >
        <ui.Tooltip value="Voice settings">
          <ui.IconButton
            icon="settings-gear"
            label="Voice settings"
            variant="ghost"
            size="normal"
            onClick={() => openSettings(ctx.sessions.current())}
          />
        </ui.Tooltip>
      </div>
    </Show>
  );
};
