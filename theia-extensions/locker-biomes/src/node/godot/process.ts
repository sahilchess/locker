// SPDX-License-Identifier: MIT

import { spawn } from 'node:child_process';

export interface RunProcessOptions {
    cwd?: string;
    /** The environment of the process. Default: `process.env`. */
    env?: NodeJS.ProcessEnv;
    /** Hard wall-clock limit. When it passes, the process and everything it started is killed. */
    timeoutMs: number;
    signal?: AbortSignal;
    /** Cap per output stream, in characters. Beyond it the middle is dropped. Default 400 000. */
    maxOutputChars?: number;
}

export interface RunProcessResult {
    stdout: string;
    stderr: string;
    /** Undefined when a signal ended the process, or when it never started. */
    exitCode?: number;
    /** The signal that ended the process, if one did. */
    exitSignal?: string;
    timedOut: boolean;
    aborted: boolean;
    /** Set when the program could not be started at all (for example it does not exist). */
    spawnError?: string;
    /** True when some output was dropped to stay under `maxOutputChars`. */
    outputTruncated: boolean;
    durationMs: number;
}

const KILL_GRACE_MS = 2000;

/** Keeps the start and the end of a stream: the first errors and the last ones are what matter. */
class HeadTailBuffer {
    private head = '';
    private tail = '';
    dropped = 0;

    constructor(private readonly limit: number) { }

    push(chunk: string): void {
        const half = Math.floor(this.limit / 2);
        if (this.head.length < half) {
            const take = half - this.head.length;
            this.head += chunk.slice(0, take);
            chunk = chunk.slice(take);
        }
        if (chunk.length === 0) {
            return;
        }
        this.tail += chunk;
        if (this.tail.length > half) {
            this.dropped += this.tail.length - half;
            this.tail = this.tail.slice(-half);
        }
    }

    toString(): string {
        return this.dropped > 0
            ? `${this.head}\n[... ${this.dropped} characters dropped ...]\n${this.tail}`
            : this.head + this.tail;
    }
}

/**
 * Runs a program to completion and collects its output. Never rejects.
 *
 * The child gets its own process group so a timeout or abort can kill the whole tree:
 * signalling only `flatpak run` leaves the sandboxed Godot running.
 */
export function runProcess(command: string, args: string[], options: RunProcessOptions): Promise<RunProcessResult> {
    const started = Date.now();
    const limit = options.maxOutputChars ?? 400_000;
    const stdout = new HeadTailBuffer(limit);
    const stderr = new HeadTailBuffer(limit);
    const isWindows = process.platform === 'win32';

    return new Promise(resolve => {
        let timedOut = false;
        let aborted = false;
        let settled = false;
        let spawnError: string | undefined;
        const timers: NodeJS.Timeout[] = [];

        const finish = (exitCode?: number, exitSignal?: string): void => {
            if (settled) {
                return;
            }
            settled = true;
            timers.forEach(clearTimeout);
            options.signal?.removeEventListener('abort', onAbort);
            process.removeListener('exit', onParentExit);
            resolve({
                stdout: stdout.toString(),
                stderr: stderr.toString(),
                exitCode,
                exitSignal,
                timedOut,
                aborted,
                spawnError,
                outputTruncated: stdout.dropped > 0 || stderr.dropped > 0,
                durationMs: Date.now() - started
            });
        };

        if (options.signal?.aborted) {
            aborted = true;
            finish();
            return;
        }

        const child = spawn(command, args, {
            cwd: options.cwd,
            env: options.env,
            detached: !isWindows,
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        });

        const kill = (signal: NodeJS.Signals): void => {
            if (child.pid === undefined) {
                return;
            }
            try {
                if (isWindows) {
                    child.kill(signal);
                } else {
                    process.kill(-child.pid, signal);
                }
            } catch {
                // Already gone.
            }
        };
        const stop = (): void => {
            kill('SIGTERM');
            timers.push(setTimeout(() => kill('SIGKILL'), KILL_GRACE_MS));
            // Last resort so a stuck pipe can never hang the caller.
            timers.push(setTimeout(() => finish(undefined, 'SIGKILL'), KILL_GRACE_MS * 2));
        };
        function onAbort(): void {
            aborted = true;
            stop();
        }
        function onParentExit(): void {
            kill('SIGKILL');
        }

        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', (chunk: string) => stdout.push(chunk));
        child.stderr.on('data', (chunk: string) => stderr.push(chunk));
        child.on('error', error => {
            spawnError = error.message;
            finish();
        });
        child.on('close', (code, signal) => finish(code ?? undefined, signal ?? undefined));

        options.signal?.addEventListener('abort', onAbort, { once: true });
        process.once('exit', onParentExit);
        timers.push(setTimeout(() => {
            timedOut = true;
            stop();
        }, options.timeoutMs));
    });
}
