import { type ChildProcess, spawn } from 'node:child_process';
import { type Engine, RUNTIMES } from '../../shared/models.ts';
import { parseLine } from '../../shared/sidecar.ts';
import { pythonPath, sidecarScript } from './installed.ts';

/** How long the sidecar may take to flush after the audio ended. */
const FINISH_TIMEOUT_MS = 60_000;

export interface LiveOptions {
  engine: Engine;
  /** Arguments after the script path, see `sidecarArgs`. */
  args: string[];
  /** Everything heard so far, replacing the previous partial. */
  onPartial: (text: string) => void;
  /** The model is loaded. Audio written before that waits in the pipe and is not lost. */
  onReady: () => void;
  /** The sidecar died or reported an error before `finish`. */
  onFailure: (message: string) => void;
}

export type Finished = { text: string } | { error: string };

/**
 * One sidecar process per recording. PCM goes in on stdin as it is recorded; text comes out on stdout. Closing stdin
 * (`finish`) makes the sidecar feed the model silence until everything is flushed, so the last words are never lost,
 * and only then does it send the final text.
 */
export class Live {
  private proc: ChildProcess | undefined;
  private buffer = '';
  private stderr = '';
  private last = '';
  private settled = false;
  private waiting: ((result: Finished) => void) | undefined;
  private result: Finished | undefined;

  constructor(private readonly options: LiveOptions) {}

  start(): void {
    const proc = spawn(pythonPath(this.options.engine), [sidecarScript, ...this.options.args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      // The model is on disk already: stay offline so a slow or filtered network cannot hold the start up.
      env: { ...process.env, HF_HUB_OFFLINE: '1', PYTHONUNBUFFERED: '1', TOKENIZERS_PARALLELISM: 'false' },
    });
    this.proc = proc;
    proc.stdout?.on('data', (data: Buffer) => this.read(data.toString()));
    proc.stderr?.on('data', (data: Buffer) => void (this.stderr = (this.stderr + data.toString()).slice(-2000)));
    proc.stdin?.on('error', () => {});
    proc.on('error', (error) =>
      this.settle({ error: `${RUNTIMES[this.options.engine].label} could not start: ${error.message}` }),
    );
    proc.on('close', (code) => {
      if (this.result) return;
      const tail = this.stderr.trim().split('\n').filter(Boolean).pop();
      this.settle({ error: tail || `The speech engine exited (${code})` });
    });
  }

  private read(chunk: string): void {
    this.buffer += chunk;
    let newline: number;
    while ((newline = this.buffer.indexOf('\n')) >= 0) {
      const message = parseLine(this.buffer.slice(0, newline));
      this.buffer = this.buffer.slice(newline + 1);
      if (!message) continue;
      if (message.type === 'ready') this.options.onReady();
      else if (message.type === 'partial') {
        this.last = message.text;
        this.options.onPartial(message.text);
      } else if (message.type === 'final') this.settle({ text: message.text });
      else this.settle({ error: message.message });
    }
  }

  /** The first outcome wins: the final text, or the error that ended the process. */
  private settle(result: Finished): void {
    if (this.settled) return;
    this.settled = true;
    this.result = result;
    if ('error' in result && !this.waiting) this.options.onFailure(result.error);
    this.waiting?.(result);
  }

  write(pcm: Uint8Array): void {
    if (this.result || !this.proc?.stdin?.writable) return;
    this.proc.stdin.write(pcm);
  }

  /** Ends the audio and waits for the final text. */
  finish(): Promise<Finished> {
    if (this.result) return Promise.resolve(this.result);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.kill();
        resolve(this.last ? { text: this.last } : { error: 'The speech engine did not finish in time' });
      }, FINISH_TIMEOUT_MS);
      this.waiting = (result) => {
        clearTimeout(timer);
        resolve(result);
      };
      this.proc?.stdin?.end();
    });
  }

  kill(): void {
    this.settled = true;
    this.result ??= { error: 'cancelled' };
    this.proc?.kill('SIGKILL');
    this.proc = undefined;
  }
}
