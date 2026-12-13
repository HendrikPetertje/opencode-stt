import { describe, expect, test } from 'bun:test';
import { defined } from '../tests/helpers.ts';
import { applyReview, joinText, planReview, takeCompleted } from './review.ts';

describe('takeCompleted', () => {
  test('a sentence is finished once the next word started', () => {
    expect(takeCompleted('Fix the bug. Then run')).toEqual({ done: ['Fix the bug.'], consumed: 13, tail: 'Then run' });
    expect(takeCompleted('Fix the bug.')).toEqual({ done: [], consumed: 0, tail: 'Fix the bug.' });
  });

  test('question and exclamation marks end sentences, closing quotes stay with them', () => {
    expect(takeCompleted('Did it work? Yes! He said "go." Then').done).toEqual([
      'Did it work?',
      'Yes!',
      'He said "go."',
    ]);
  });

  test('a dot inside a token is no boundary', () => {
    expect(takeCompleted('Use v1.2 and example.com today').done).toEqual([]);
  });

  test('leading space is skipped and counted as consumed', () => {
    const taken = takeCompleted('  One. Two');
    expect(taken.done).toEqual(['One.']);
    expect('  One. Two'.slice(taken.consumed)).toBe('Two');
  });

  test('a trailing space after the last full stop finishes the sentence', () => {
    expect(takeCompleted('One. ')).toEqual({ done: ['One.'], consumed: 5, tail: '' });
  });

  test('the consumed part can be cut off the front as more text comes in', () => {
    const text = 'One. Two. Thr';
    const first = takeCompleted(text);
    expect(first.done).toEqual(['One.', 'Two.']);
    expect(takeCompleted(`${text.slice(first.consumed)}ee. Four`).done).toEqual(['Three.']);
  });
});

describe('planReview', () => {
  const text = 'One. Two. Three. Four.';

  test('the last sentences are the target, the rest is context', () => {
    expect(planReview(text, 2)).toEqual({ context: 'One. Two.', target: 'Three. Four.', start: 10 });
    expect(planReview(text, 1)).toEqual({ context: 'One. Two. Three.', target: 'Four.', start: 17 });
  });

  test('0 is the whole text, a window larger than the text too', () => {
    expect(planReview(text, 0)).toEqual({ context: '', target: text, start: 0 });
    expect(planReview(text, 9)).toEqual({ context: '', target: text, start: 0 });
  });

  test('nothing to review in empty text', () => {
    expect(planReview('  ', 2)).toBeUndefined();
  });
});

describe('applyReview', () => {
  test('replaces the target and keeps text that grew behind it', () => {
    const plan = defined(planReview('One. Two. Three.', 1));
    expect(applyReview('One. Two. Three.', plan, 'Third.')).toBe('One. Two. Third.');
    expect(applyReview('One. Two. Three. Four.', plan, 'Third.')).toBe('One. Two. Third. Four.');
  });

  test('a changed target or an empty answer is dropped', () => {
    const plan = defined(planReview('One. Two.', 1));
    expect(applyReview('One. Other.', plan, 'X')).toBeUndefined();
    expect(applyReview('One. Two.', plan, '  ')).toBeUndefined();
  });
});

describe('joinText', () => {
  test('one space between the parts', () => {
    expect(joinText('One.', 'Two')).toBe('One. Two');
    expect(joinText('', 'Two')).toBe('Two');
    expect(joinText('One.', '')).toBe('One.');
  });
});
