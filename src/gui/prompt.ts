/** The part of the host's composer the dictation needs. */
export interface PromptField {
  text(): string;
  setText(text: string): void;
}

type Editable = HTMLElement | HTMLTextAreaElement | HTMLInputElement;

const CANDIDATES = '[contenteditable="true"], [contenteditable="plaintext-only"], textarea';
const PLACEHOLDER = /ask anything/i;

const visible = (el: Element) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

const placeholderOf = (el: Element) =>
  [
    el.getAttribute('data-placeholder'),
    el.getAttribute('placeholder'),
    el.getAttribute('aria-label'),
    el.getAttribute('aria-placeholder'),
  ]
    .filter(Boolean)
    .join(' ');

/**
 * The prompt of a screen the host gives plugins no composer for (Home, a draft before its folder is chosen). The
 * host's markup is not an API: this is best effort, and undefined when nothing fits. Re-check after OpenCode
 * upgrades.
 */
export const findPrompt = (): Editable | undefined => {
  const all = Array.from(document.querySelectorAll<Editable>(CANDIDATES)).filter(visible);
  const named = all.find((el) => PLACEHOLDER.test(placeholderOf(el)) || el.closest('[data-component*="prompt"]'));
  if (named) return named;
  // Else the lowest editable field on the screen: the prompt sits at the bottom.
  return all.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
};

const isText = (el: Editable): el is HTMLTextAreaElement | HTMLInputElement => 'value' in el;

/** A prompt element as a field: reading its text and replacing all of it the way typing would (so the host sees it). */
export const promptField = (el: Editable): PromptField => ({
  // biome-ignore lint/performance/useDomNodeTextContent: innerText keeps the line breaks of a contenteditable, textContent drops them
  text: () => (isText(el) ? el.value : (el.innerText ?? '').replace(/\n$/, '')),
  setText: (text) => {
    el.focus();
    if (isText(el)) el.select();
    else {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    if (!text) document.execCommand('delete');
    else if (!document.execCommand('insertText', false, text) && isText(el)) {
      el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  },
});
