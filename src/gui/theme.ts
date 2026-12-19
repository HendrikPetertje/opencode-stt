/** The Rosé Pine names of the old window, as the desktop's semantic color tokens. */
export const TONE = {
  ok: 'status-success',
  bad: 'status-danger',
  warn: 'status-warning',
  muted: 'text-weak',
} as const satisfies Record<string, SemanticToken>;
