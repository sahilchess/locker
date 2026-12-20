// SPDX-License-Identifier: MIT

import { ChildProcess, spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { condenseGradleLog, DEFAULT_BUILD_RESULT_CHARS } from './gradleLog.js';
import { readTestFailures } from './testResults.js';

export interface GradleBuildOptions {
    /** Folder that holds `gradlew` and `build.gradle`. */
    projectRoot: string;
    /** JDK to build with, normally `<wpilib install>/jdk`. Without it the JDK already on the environment is used. */
    javaHome?: string;
    /** Gradle tasks to run (default `build`). */
    tasks?: string[];
    /** Extra Gradle arguments, e.g. `--offline` or `--no-daemon`. */
    extraArgs?: string[];
    /** Default 5 minutes. */
    timeoutMs?: number;
    signal?: AbortSignal;
    /** Upper bound for `summary` (default 4000 characters). */
    maxChars?: number;
    /** Environment for Gradle, before `javaHome` is applied to it. Nothing is added from `process.env`. Default: `process.env`. */
    env?: NodeJS.ProcessEnv;
}

export interface GradleBuildResult {
    success: boolean;
    /** Undefined when Gradle did not exit by itself (timeout, cancelled, could not start). */
    exitCode?: number;
    timedOut: boolean;
    aborted: boolean;
    durationMs: number;
    /** Condensed report for the model: outcome, compiler errors, failed tests. Never the full log. */
    summary: string;
}

export const DEFAULT_GRADLE_TIMEOUT_MS = 5 * 60 * 1000;
// Compiler errors come early and Gradle's verdict comes last, so when a log is huge the middle is what goes.
const KEEP_HEAD_CHARS = 1024 * 1024;
const KEEP_TAIL_CHARS = 1024 * 1024;
const KILL_GRACE_MS = 5000;
// How long to wait for the output pipes after the process exited (a leftover child can hold them open).
const PIPE_GRACE_MS = 2000;

/** Collects process output but drops the middle once it grows past head + tail. */
class OutputBuffer {
    private head = '';
    private tail = '';

    append(text: string): void {
        const room = KEEP_HEAD_CHARS - this.head.length;
        if (room > 0) {
            this.head += text.slice(0, room);
        }
        if (text.length > Math.max(0, room)) {
            this.tail = (this.tail + text.slice(Math.max(0, room))).slice(-KEEP_TAIL_CHARS);
        }
    }

    /**
     * Returns a writer for one stream that only passes on whole lines. stdout and stderr arrive as separate
     * chunks, and a chunk can end mid-line: writing chunks straight through could splice two lines together.
     */
    lineWriter(): { write(chunk: string): void; flush(): void } {
        let pending = '';
        return {
            write: chunk => {
                pending += chunk;
                const lastNewline = pending.lastIndexOf('\n');
                if (lastNewline !== -1) {
                    this.append(pending.slice(0, lastNewline + 1));
                    pending = pending.slice(lastNewline + 1);
                }
            },
            flush: () => {
                if (pending) {
                    this.append(`${pending}\n`);
                    pending = '';
                }
            }
        };
    }

    toString(): string {
        return this.tail ? `${this.head}\n${this.tail}` : this.head;
    }
}

function killTree(child: ChildProcess, force: boolean, env: NodeJS.ProcessEnv): void {
    if (child.pid === undefined) {
        return;
    }
    try {
        if (process.platform === 'win32') {
            // gradlew.bat runs under cmd.exe, so the Java process is a grandchild: take the whole tree.
            spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { env, stdio: 'ignore', windowsHide: true }).on('error', () => undefined);
        } else {
            // The child leads its own process group (detached), so a negative pid reaches the JVM too.
            process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM');
        }
    } catch {
        // Already gone.
    }
}

function seconds(ms: number): string {
    return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

interface ProcessOutcome {
    exitCode?: number;
    startError?: Error;
}

function waitForExit(child: ChildProcess): Promise<ProcessOutcome> {
    return new Promise(resolve => {
        let pipeTimer: NodeJS.Timeout | undefined;
        const finish = (outcome: ProcessOutcome): void => {
            if (pipeTimer) {
                clearTimeout(pipeTimer);
            }
            resolve(outcome);
        };
        child.once('error', startError => finish({ startError }));
        // "close" means the output has been read to the end; "exit" alone only starts a short wait for it.
        child.once('close', code => finish({ exitCode: code ?? undefined }));
        child.once('exit', code => {
            pipeTimer = setTimeout(() => finish({ exitCode: code ?? undefined }), PIPE_GRACE_MS);
        });
    });
}

/**
 * Runs the project's Gradle wrapper and returns a condensed result. Resolves (never rejects) for build
 * failures, timeouts, cancellation and a missing wrapper; `summary` explains what happened.
 */
export async function runGradleBuild(options: GradleBuildOptions): Promise<GradleBuildResult> {
    const { projectRoot, javaHome, signal } = options;
    const timeoutMs = options.timeoutMs ?? DEFAULT_GRADLE_TIMEOUT_MS;
    const isWindows = process.platform === 'win32';
    const wrapper = isWindows ? 'gradlew.bat' : 'gradlew';
    const startedAt = Date.now();
    const notRun = (message: string, wasAborted = false): GradleBuildResult =>
        ({ success: false, timedOut: false, aborted: wasAborted, durationMs: Date.now() - startedAt, summary: message });

    if (signal?.aborted) {
        return notRun('BUILD CANCELLED before it started.', true);
    }
    try {
        await fs.access(path.join(projectRoot, wrapper));
    } catch {
        return notRun(`BUILD NOT RUN: there is no Gradle wrapper (${wrapper}) in ${projectRoot}.`);
    }

    const args = [...(options.tasks ?? ['build']), '--console=plain', ...(options.extraArgs ?? [])];
    const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
    if (javaHome) {
        env.JAVA_HOME = javaHome;
        const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
        env[pathKey] = `${path.join(javaHome, 'bin')}${path.delimiter}${env[pathKey] ?? ''}`;
    }
    // `sh gradlew` also works when the file lost its executable bit (common after a zip download or a Windows checkout).
    const child = isWindows
        ? spawn(wrapper, args, { cwd: projectRoot, env, shell: true, windowsHide: true })
        : spawn('sh', [wrapper, ...args], { cwd: projectRoot, env, detached: true });

    const output = new OutputBuffer();
    const writers = [child.stdout, child.stderr].map(stream => {
        const writer = output.lineWriter();
        stream?.setEncoding('utf8').on('data', (chunk: string) => writer.write(chunk));
        return writer;
    });

    let timedOut = false;
    let aborted = false;
    let forceKill: NodeJS.Timeout | undefined;
    const stop = (): void => {
        killTree(child, false, env);
        forceKill = setTimeout(() => killTree(child, true, env), KILL_GRACE_MS);
    };
    const timer = setTimeout(() => {
        timedOut = true;
        stop();
    }, timeoutMs);
    const onAbort = (): void => {
        aborted = true;
        stop();
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const outcome = await waitForExit(child);
    clearTimeout(timer);
    if (forceKill) {
        clearTimeout(forceKill);
    }
    signal?.removeEventListener('abort', onAbort);
    writers.forEach(writer => writer.flush());

    if (outcome.startError) {
        return notRun(`BUILD NOT RUN: could not start ${wrapper}: ${outcome.startError.message}`);
    }
    const durationMs = Date.now() - startedAt;
    const success = outcome.exitCode === 0 && !timedOut && !aborted;
    let headline: string;
    if (timedOut) {
        headline = `BUILD TIMED OUT after ${seconds(timeoutMs)} and was stopped. Errors seen so far, if any:`;
    } else if (aborted) {
        headline = 'BUILD CANCELLED. Errors seen so far, if any:';
    } else if (success) {
        headline = `BUILD SUCCESSFUL in ${seconds(durationMs)}`;
    } else {
        headline = `BUILD FAILED in ${seconds(durationMs)} (exit code ${outcome.exitCode ?? 'unknown'})`;
    }
    const summary = condenseGradleLog(output.toString(), {
        success,
        projectRoot,
        headline,
        testMessages: success ? undefined : await readTestFailures(projectRoot, startedAt),
        maxChars: options.maxChars ?? DEFAULT_BUILD_RESULT_CHARS
    });
    return { success, exitCode: timedOut || aborted ? undefined : outcome.exitCode, timedOut, aborted, durationMs, summary };
}
