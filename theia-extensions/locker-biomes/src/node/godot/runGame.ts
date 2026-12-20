// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { PROJECT_FILE } from './detect.js';
import { GodotExecutable, describeGodotExecutable, getGodotVersion, godotCommandLine } from './godotExecutable.js';
import { importReason } from './importCheck.js';
import { runProcess } from './process.js';
import { GodotIssue, formatRunReport, parseRunStreams } from './runOutput.js';

export interface RunGameOptions {
    /** Folder containing `project.godot`. */
    projectDir: string;
    executable: GodotExecutable;
    /**
     * How long to run, 1 to 120. Headless this is game time, simulated as fast as the machine
     * allows; with a window it is real time before the window is closed. Default 8.
     */
    seconds?: number;
    /** Default true: no window, no audio. */
    headless?: boolean;
    /** `res://` path of a scene to run instead of the project's main scene. */
    scene?: string;
    signal?: AbortSignal;
    /** Do not run Godot's import step even if the project seems to need it. */
    skipImport?: boolean;
    /** Environment for the game and for every other Godot process of the run (version check, import). Default: `process.env`. */
    env?: NodeJS.ProcessEnv;
}

export interface RunGameResult {
    /** False when Godot could not be launched, the project failed to load, or the engine crashed. */
    started: boolean;
    /** Undefined when Godot was stopped or killed instead of exiting by itself. */
    exitCode?: number;
    timedOut: boolean;
    aborted: boolean;
    /** Distinct problems found in the output. */
    issues: GodotIssue[];
    /** Condensed text for the model, at most about 4000 characters. Never the full log. */
    report: string;
}

const FPS = 60;
const IMPORT_TIMEOUT_MS = 180_000;
/** Extra wall time a headless run gets on top of its game time, for engine start-up on a busy machine. */
const HEADLESS_GRACE_MS = 20_000;

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/**
 * Runs the project for a bounded time and reports the problems Godot printed.
 *
 * Headless runs use `--fixed-fps 60 --quit-after N`: every frame advances the game by 1/60 s
 * regardless of real time, so "8 seconds" is deterministic and usually finishes in a second or
 * two. (Without `--fixed-fps` a headless Godot spins frames far faster than physics ticks.)
 */
export async function runGame(options: RunGameOptions): Promise<RunGameResult> {
    const { projectDir, executable, signal, env } = options;
    const headless = options.headless ?? true;
    const duration = Math.min(120, Math.max(1, options.seconds ?? 8));
    const frames = Math.round(duration * FPS);
    const notes: string[] = [];

    // Godot opens its project manager when the folder has no project, and exits cleanly: catch that here.
    if (!await fs.stat(path.join(projectDir, PROJECT_FILE)).then(stat => stat.isFile(), () => false)) {
        return {
            started: false, timedOut: false, aborted: false, issues: [],
            report: `Nothing was run: ${projectDir} has no ${PROJECT_FILE}, so it is not a Godot project folder.`
        };
    }

    const version = await getGodotVersion(executable, env);
    if (version && version.major < 4) {
        return {
            started: false, timedOut: false, aborted: false, issues: [],
            report: `Nothing was run: this tool drives Godot 4 or newer, but the installed Godot is ${version.label}.`
        };
    }

    if (!options.skipImport) {
        const reason = await importReason(projectDir);
        if (reason) {
            const importer = godotCommandLine(executable, ['--headless', '--path', projectDir, '--import'], [projectDir]);
            const imported = await runProcess(importer.command, importer.args, {
                cwd: projectDir, env, timeoutMs: IMPORT_TIMEOUT_MS, signal, maxOutputChars: 20_000
            });
            if (imported.timedOut) {
                notes.push(`Godot's import step was started because ${reason}, but did not finish in ${seconds(IMPORT_TIMEOUT_MS)}; `
                    + 'errors below may come from that.');
            } else if (!imported.aborted && !imported.spawnError) {
                notes.push(`Ran Godot's import step first (${seconds(imported.durationMs)}) because ${reason}.`);
            }
        }
    }

    const godotArgs = ['--path', projectDir];
    if (headless) {
        godotArgs.push('--headless', '--fixed-fps', String(FPS), '--quit-after', String(frames));
    }
    if (options.scene) {
        godotArgs.push(options.scene);
    }
    const { command, args } = godotCommandLine(executable, godotArgs, [projectDir]);
    const timeoutMs = duration * 1000 + (headless ? HEADLESS_GRACE_MS : 0);
    const result = await runProcess(command, args, { cwd: projectDir, env, timeoutMs, signal });
    const parsed = parseRunStreams(result.stdout, result.stderr);

    const what = `${options.scene ?? 'the main scene'} with Godot${version ? ` ${version.label}` : ''}`;
    const invalidProject = /Invalid project path specified/.test(result.stdout + result.stderr);
    let headline: string;
    if (result.spawnError) {
        headline = `Could not start Godot (${describeGodotExecutable(executable)}): ${result.spawnError}`;
    } else if (result.aborted) {
        headline = `The run of ${what} was cancelled after ${seconds(result.durationMs)}.`;
    } else if (invalidProject) {
        headline = `Godot could not open the project folder ${projectDir}.`;
    } else if (result.timedOut && headless) {
        headline = `Ran ${what} headless, but stopped it at the ${seconds(timeoutMs)} time limit before it finished ${frames} frames: `
            + 'the game is very heavy or stuck in a loop.';
    } else if (result.timedOut) {
        headline = `Ran ${what} in a window for ${duration} s, then closed it.`;
    } else if (result.exitCode === 0 && headless) {
        headline = `Ran ${what} headless for ${frames} frames (${duration} s of game time at ${FPS} fps, no input pressed) `
            + `in ${seconds(result.durationMs)}; exit code 0.`;
    } else if (result.exitCode === 0) {
        headline = `Ran ${what} in a window; it was closed after ${seconds(result.durationMs)} with exit code 0.`;
    } else {
        const how = result.exitCode === undefined ? `signal ${result.exitSignal ?? 'unknown'}` : `code ${result.exitCode}`;
        headline = `Godot exited with ${how} after ${seconds(result.durationMs)} while running ${what}: the project failed to start or stopped with an error.`;
    }
    if (result.outputTruncated) {
        notes.push('The output was very large; the middle was dropped, so repeat counts are lower bounds.');
    }

    return {
        started: !result.spawnError && !invalidProject && !parsed.crash && (result.exitCode === 0 || result.timedOut || result.aborted),
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        aborted: result.aborted,
        issues: parsed.issues,
        report: formatRunReport([headline, ...notes].join('\n'), parsed)
    };
}
