import { describe, expect, test } from 'bun:test';
import { cleanAnswer, DEFAULT_SYSTEM_PROMPT, questionPrompt, systemPrompt } from './prompt.ts';

describe('prompt', () => {
  test('custom prompt replaces the default', () => {
    expect(systemPrompt(undefined)).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(systemPrompt('  ')).toBe(DEFAULT_SYSTEM_PROMPT);
    expect(systemPrompt('mine')).toBe('mine');
  });

  test('the question carries the title, the context and the text to revise', () => {
    const question = questionPrompt('Third.', 'One. Two.', 'Fix login');
    expect(question).toContain('Session title: Fix login');
    expect(question).toContain('<context>\nOne. Two.\n</context>');
    expect(question).toContain('<revise>\nThird.\n</revise>');
  });

  test('title and context are left out when there are none', () => {
    const question = questionPrompt('hello', undefined, undefined);
    expect(question).not.toContain('Session title');
    expect(question).not.toContain('<context>');
    expect(question).toBe('<revise>\nhello\n</revise>');
    expect(questionPrompt('hello', '  ', undefined)).not.toContain('<context>');
  });

  test('answers lose fences, revise tags and wrapping quotes only', () => {
    expect(cleanAnswer('  Fix the bug.  ')).toBe('Fix the bug.');
    expect(cleanAnswer('```\nFix the bug.\n```')).toBe('Fix the bug.');
    expect(cleanAnswer('<revise>\nFix the bug.\n</revise>')).toBe('Fix the bug.');
    expect(cleanAnswer('"Fix the bug."')).toBe('Fix the bug.');
    expect(cleanAnswer('He said "stop" and "go"')).toBe('He said "stop" and "go"');
    expect(cleanAnswer('"a" and "b"')).toBe('"a" and "b"');
  });
});
