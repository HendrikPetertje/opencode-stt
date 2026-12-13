import { applyReview, joinText, planReview, type ReviewPlan, takeCompleted } from '../../shared/review.ts';
import { logError } from '../../utils/log.ts';
import { addCost, settingsOf, touch } from '../repositories/store.ts';
import type { Dictation, Take } from '../types.ts';
import { show } from './notify.ts';

/** Stand-in session for recordings made before a chat exists (the TUI's home screen). */
export const HOME_KEY = 'home';

const IDLE_POLL_MS = 50;

export const reviewEnabled = (d: Dictation) => settingsOf(d).review && !!settingsOf(d).model;

/** Sends the sentences in `plan` to the reviewer model; the corrected text, or undefined when it failed. */
const review = async (d: Dictation, current: Take, plan: ReviewPlan): Promise<string | undefined> => {
  try {
    const reply = await d.deps.normalize({
      sessionID: current.sessionID === HOME_KEY ? undefined : current.sessionID,
      model: settingsOf(d).model,
      text: plan.target,
      context: plan.context || undefined,
      title: current.sessionID === HOME_KEY ? undefined : await d.deps.titleOf?.(current.sessionID),
    });
    if ('text' in reply) {
      addCost(d, current.sessionID, reply.usage ?? undefined);
      touch(d);
      return reply.text;
    }
    logError('review', reply.error);
  } catch (error) {
    logError('dictation review', error);
  }
  addCost(d, current.sessionID, undefined);
  touch(d);
  current.reviewFailed = true;
  return undefined;
};

export const reviewOnce = async (d: Dictation, current: Take) => {
  const plan = planReview(current.committed, settingsOf(d).reviewWindow);
  if (!plan) return;
  const answer = await review(d, current, plan);
  if (answer === undefined || current.cancelled) return;
  const next = applyReview(current.committed, plan, answer);
  if (next !== undefined) current.committed = next;
};

/** Reviews while recording; a call that arrives during a review marks it stale, so it runs again afterwards. */
const reviewLive = async (d: Dictation, current: Take) => {
  if (current.reviewing) {
    current.stale = true;
    return;
  }
  current.reviewing = true;
  try {
    do {
      current.stale = false;
      await reviewOnce(d, current);
      if (!current.cancelled) show(d, current);
    } while (current.stale && !current.cancelled);
  } finally {
    current.reviewing = false;
  }
};

/** Waits until a running live review is done. */
export const idle = async (current: Take) => {
  while (current.reviewing) await new Promise((resolve) => setTimeout(resolve, IDLE_POLL_MS));
};

/** The speech engine reported everything heard so far: commit the finished sentences and show the text. */
export const hear = (d: Dictation, current: Take, text: string) => {
  current.heard = text;
  const found = takeCompleted(text);
  if (found.done.length < current.taken) return;
  const fresh = found.done.slice(current.taken);
  current.tail = found.tail;
  if (fresh.length > 0) {
    current.taken = found.done.length;
    current.committed = joinText(current.committed, fresh.join(' '));
    if (reviewEnabled(d)) void reviewLive(d, current);
  }
  show(d, current);
};
