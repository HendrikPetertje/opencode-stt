import { type ChildProcess, spawn } from 'node:child_process';
import { type Backend, levelOf, outputArgs, pcmRms, recordArgs, seconds } from '../shared/audio.ts';

export interface StartOptions {
  backend: Backend;
  mic?: string;
  /** Every block of samples (16 kHz mono 16-bit little endian), as it is recorded. */
  onAudio: (pcm: Uint8Array) => void;
  /** 0..1 meter value, about ten times a second. */
  onLevel: (level: number) => void;
  /** Called when sox dies on its own (permission denied, device gone). */
  onFailure: (message: string) => void;
}

/**
 * One sox process at a time. sox streams raw samples; this class measures the level for the meter and hands the
 * samples on. The audio is never kept: it goes to the speech engine and is gone.
 */
export class Recorder {
  private proc: ChildProcess | undefined;
  private stderr = '';
  private stopping = false;
  private bytes = 0;
  /** A sample can be split over two reads; its first byte waits here. */
  private carry: number | undefined;

  get active(): boolean {
    return this.proc !== undefined;
  }

  start(options: StartOptions): void {
    if (this.proc) return;
    this.bytes = 0;
    this.carry = undefined;
    this.stderr = '';
    this.stopping = false;
    const proc = spawn('sox', [...recordArgs(options.backend, options.mic), ...outputArgs()], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.proc = proc;
    proc.stdout?.on('data', (data: Buffer) => this.take(data, options));
    proc.stderr?.on('data', (data) => void (this.stderr += data.toString()));
    proc.on('error', (error) => {
      this.proc = undefined;
      options.onFailure(
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? 'sox not found: brew install sox'
          : `Recording failed: ${error.message}`,
      );
    });
    proc.on('exit', (code) => {
      if (this.proc === proc) this.proc = undefined;
      if (this.stopping || code === 0 || code === null) return;
      options.onFailure(`Recording error: ${this.stderr.trim().split('\n').pop() || `sox exited (${code})`}`);
    });
  }

  private take(data: Buffer, options: StartOptions): void {
    let bytes: Uint8Array = data;
    if (this.carry !== undefined) {
      bytes = Buffer.concat([Buffer.from([this.carry]), data]);
      this.carry = undefined;
    }
    if (bytes.length % 2 === 1) {
      this.carry = bytes[bytes.length - 1];
      bytes = bytes.subarray(0, bytes.length - 1);
    }
    if (bytes.length === 0) return;
    this.bytes += bytes.length;
    options.onLevel(levelOf(pcmRms(bytes)));
    options.onAudio(bytes);
  }

  /**
   * Stops sox and waits until its last samples were handed on (the process closes its stdout only after they were
   * read), so nothing recorded is lost. Returns the seconds recorded.
   */
  async stop(): Promise<number> {
    const proc = this.proc;
    if (proc) {
      this.stopping = true;
      const closed = new Promise<void>((resolve) => proc.once('close', () => resolve()));
      proc.kill('SIGINT');
      await Promise.race([closed, new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
      if (proc.exitCode === null) proc.kill('SIGKILL');
      this.proc = undefined;
    }
    return seconds(this.bytes);
  }

  cancel(): void {
    this.stopping = true;
    this.proc?.kill('SIGKILL');
    this.proc = undefined;
  }
}
