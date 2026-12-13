/**
 * The sentence bookkeeping behind live review. Nemotron writes its own punctuation, so a sentence is finished once the
 * next word started: `[.?!]` (plus closing quotes or brackets) followed by whitespace. Finished sentences are
 * "committed"; the unfinished tail keeps changing while you speak and is never sent to the reviewer.
 */

const BOUNDARY = /(?<=[.?!]["')\]]*)\s+/g;

/** Two pieces of text with a single space between them. */
export const joinText = (a: string, b: string): string => {
  const left = a.trim();
  const right = b.trim();
  return left && right ? `${left} ${right}` : left || right;
};

export interface Taken {
  /** Finished sentences, trimmed. */
  done: string[];
  /** How much of `text` they used, including the whitespace after the last one. */
  consumed: number;
  /** What is left: the sentence still being spoken. */
  tail: string;
}

/** Splits the finished sentences off the front of `text`. */
export function takeCompleted(text: string): Taken {
  const done: string[] = [];
  let consumed = text.length - text.trimStart().length;
  for (const match of text.matchAll(BOUNDARY)) {
    // biome-ignore lint/style/noNonNullAssertion: every match of matchAll has an index
    const at = match.index!;
    if (at < consumed) continue;
    const sentence = text.slice(consumed, at).trim();
    if (sentence) done.push(sentence);
    consumed = at + match[0].length;
  }
  return { done, consumed, tail: text.slice(consumed) };
}

interface Span {
  start: number;
  end: number;
}

function spansOf(text: string): Span[] {
  const spans: Span[] = [];
  let start = text.length - text.trimStart().length;
  for (const match of text.matchAll(BOUNDARY)) {
    // biome-ignore lint/style/noNonNullAssertion: every match of matchAll has an index
    const at = match.index!;
    if (at > start) spans.push({ start, end: at });
    start = at + match[0].length;
  }
  if (text.trimEnd().length > start) spans.push({ start, end: text.trimEnd().length });
  return spans;
}

export interface ReviewPlan {
  /** Earlier sentences the reviewer reads but must not repeat. */
  context: string;
  /** The sentences it may rewrite: the last `window` of the text (all of it when `window` is 0). */
  target: string;
  /** Where `target` starts in the text it was cut from. */
  start: number;
}

/** What to send for review: the last `window` sentences of `text` as the target, the rest as context. */
export function planReview(text: string, window: number): ReviewPlan | undefined {
  const spans = spansOf(text);
  if (spans.length === 0) return undefined;
  const first = window <= 0 ? 0 : Math.max(0, spans.length - window);
  const start = spans[first].start;
  return { context: text.slice(0, start).trim(), target: text.slice(start).trim(), start };
}

/**
 * Puts the reviewer's answer in place of the target. The text may have grown behind the target while the call was
 * out: that is kept. Returns undefined when the target changed or the answer is empty, so a stale answer is dropped.
 */
export function applyReview(text: string, plan: ReviewPlan, answer: string): string | undefined {
  const reply = answer.trim();
  if (!reply || text.slice(plan.start, plan.start + plan.target.length) !== plan.target) return undefined;
  return text.slice(0, plan.start) + reply + text.slice(plan.start + plan.target.length);
}
