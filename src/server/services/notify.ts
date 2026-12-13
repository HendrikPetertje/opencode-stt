import { joinText } from '../../shared/review.ts';
import type { Dictation, Phase, Take } from '../types.ts';

/** Tells the clients the phase, whether the engine is ready and which take it is. */
export const status = (d: Dictation) =>
  d.deps.emit('status', {
    phase: d.phase,
    ready: d.ready,
    busy: d.busy,
    takeId: d.take?.id ?? null,
    sessionID: d.take?.sessionID ?? null,
  });

export const setPhase = (d: Dictation, next: Phase) => {
  d.phase = next;
  status(d);
};

/** What the prompt should show while recording: the reviewed sentences and the one being spoken. */
export const show = (d: Dictation, current: Take) =>
  d.deps.emit('text', {
    takeId: current.id,
    sessionID: current.sessionID,
    text: joinText(current.committed, current.tail),
  });
