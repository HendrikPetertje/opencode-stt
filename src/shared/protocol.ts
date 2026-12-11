import type { CallUsage } from "./cost.ts";

/** What the TUI sends to the server's `normalize` method (the review call). */
export interface NormalizeInput {
  /** The session the transcript is for: a priced call runs on it, and its cost is charged to it. */
  sessionID?: string;
  /** Reviewer as `provider/model`. */
  model: string;
  /** The sentences to correct. */
  text: string;
  /** Earlier sentences, for understanding only. */
  context?: string;
  /** Session title, to resolve "that function" and similar. */
  title?: string;
}

/** `usage` is null when the call could not be priced (`generate.text` fallback). */
export type NormalizeReply = { text: string; usage: CallUsage | null } | { error: string };
