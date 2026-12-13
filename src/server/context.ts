import { parseOptions } from '../shared/options.ts';
import { systemPrompt } from '../shared/prompt.ts';
import { logError } from '../utils/log.ts';
import { processState } from './repositories/process-state.ts';
import { loadPromptFile } from './repositories/prompt-file.ts';
import { createReviewer, type Reviewer } from './repositories/reviewer.ts';
import type { Ctx, Shared } from './types.ts';

/** Everything the controllers share, built once in `setup`. */
export interface Server {
  ctx: Ctx;
  options: ReturnType<typeof parseOptions>;
  /** The review call; undefined when its hooks could not start (the settings still load). */
  reviewer: Reviewer | undefined;
  shared: Shared;
}

export async function createServer(ctx: Ctx): Promise<Server> {
  const options = parseOptions(ctx.options as Record<string, unknown>);
  let reviewer: Reviewer | undefined;
  try {
    reviewer = await createReviewer(ctx, systemPrompt(loadPromptFile(options.prompt)));
  } catch (error) {
    logError('normalizer could not start', error);
  }
  return { ctx, options, reviewer, shared: processState() };
}
