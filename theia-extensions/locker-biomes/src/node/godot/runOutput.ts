// SPDX-License-Identifier: MIT

/**
 * Turns Godot's console output into a short report. Godot 4.5+ prints problems as blocks:
 *
 *     SCRIPT ERROR: Cannot call method 'queue_free' on a null value.
 *               at: _process (res://scripts/player.gd:44)
 *               GDScript backtrace (most recent call first):
 *                   [0] _process (res://scripts/player.gd:44)
 *     ERROR: Node not found: "Missing" (relative to "/root/Main").
 *        at: get_node (scene/main/node.cpp:1975)
 *        GDScript backtrace (most recent call first):
 *            [0] _ready (res://scripts/main.gd:8)
 *
 * For engine-side errors `at:` names C++ code, so the script location comes from the backtrace.
 * A script error inside `_process` repeats every frame, hence the de-duplication.
 */

export interface GodotIssue {
    severity: 'error' | 'warning';
    /** As printed: `SCRIPT ERROR`, `ERROR`, `WARNING` or `SHADER ERROR`. */
    label: string;
    message: string;
    /** `res://path:line` of the script or scene involved, when the output names one. */
    location?: string;
    /** Function the problem was raised in, e.g. `_physics_process`. */
    function?: string;
    /** Callers from the GDScript backtrace, nearest first: `_ready (res://main.gd:12)`. */
    callers: string[];
    /** How many times the identical problem was printed. */
    count: number;
}

export interface ParsedRunOutput {
    /** Distinct problems in order of first appearance. */
    issues: GodotIssue[];
    /** Lines the game printed itself (`print`, `printerr`); engine banner removed. */
    printed: string[];
    /** Set when the engine crashed, e.g. `signal 11 at _process (res://x.gd:21)`. */
    crash?: string;
}

const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const HEADER = /^(?:USER )?(SCRIPT ERROR|SHADER ERROR|ERROR|WARNING): ?(.*)$/;
const FRAME = /^\s+\[\d+\] (.+?) \((res:\/\/[^)]*?:\d+)\)\s*$/;
const RES_LOCATION = /res:\/\/[^\s:()'"]+:\d+/;
const CRASH_RULE = /^={20,}$/;

function finish(issue: GodotIssue, frames: Array<{ function: string; location: string }>): void {
    if (!issue.location && frames.length > 0) {
        issue.location = frames[0].location;
        issue.function = frames[0].function;
    }
    // Scene parse errors carry the location in the message: `res://main.tscn:57 - Parse Error: ...`.
    issue.location ??= RES_LOCATION.exec(issue.message)?.[0];
    issue.callers = frames
        .filter(frame => frame.location !== issue.location)
        .map(frame => `${frame.function} (${frame.location})`);
}

/** Parses one output stream (stdout or stderr). */
export function parseGodotOutput(text: string): ParsedRunOutput {
    const unique = new Map<string, GodotIssue>();
    const printed: string[] = [];
    let crash: string | undefined;
    let current: GodotIssue | undefined;
    let frames: Array<{ function: string; location: string }> = [];
    let inCrashDump = false;

    const close = (): void => {
        if (!current) {
            return;
        }
        finish(current, frames);
        const key = `${current.label}\n${current.message}\n${current.location ?? ''}`;
        const seen = unique.get(key);
        if (seen) {
            seen.count++;
        } else {
            unique.set(key, current);
        }
        current = undefined;
        frames = [];
    };

    const lines = text.replace(ANSI, '').split(/\r?\n/).map(line => line.trimEnd());
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        // The crash handler prints a rule of `=`, then `handle_crash:`, the native backtrace and
        // the GDScript backtrace. Nothing from the game can follow it. (The next-line check keeps
        // a game that prints its own `=====` separator from being mistaken for a crash.)
        if (!inCrashDump && CRASH_RULE.test(line) && lines[i + 1]?.startsWith('handle_crash:')) {
            close();
            inCrashDump = true;
            crash = 'crash';
            continue;
        }
        if (inCrashDump) {
            const signal = /Program crashed with signal (\d+)/.exec(line);
            const crashFrame = FRAME.exec(line);
            if (signal) {
                crash = `signal ${signal[1]}`;
            } else if (crashFrame && !crash?.includes(' at ')) {
                crash += ` at ${crashFrame[1]} (${crashFrame[2]})`;
            }
            continue;
        }
        const header = HEADER.exec(line);
        if (header) {
            close();
            current = {
                severity: header[1] === 'WARNING' ? 'warning' : 'error',
                label: header[1],
                message: header[2].trim(),
                callers: [],
                count: 1
            };
            continue;
        }
        const frame = FRAME.exec(line);
        if (/^\s/.test(line) && current) {
            const at = /^\s+at: (.*)$/i.exec(line);
            if (at) {
                const location = RES_LOCATION.exec(at[1])?.[0];
                if (location) {
                    current.location = location;
                    // Parse errors are reported "at GDScript::reload", which is not a script function.
                    const name = /^(\S.*?) \(/.exec(at[1])?.[1];
                    current.function = name?.includes('::') ? undefined : name;
                }
            } else if (frame) {
                frames.push({ function: frame[1], location: frame[2] });
            }
            continue;
        }
        close();
        const isEngineNoise = Boolean(frame) || /^Godot Engine v\d/.test(line) || line.includes(' - Using Device') || /^\s*GDScript backtrace/.test(line);
        if (line.trim() !== '' && !isEngineNoise) {
            printed.push(line);
        }
    }
    close();
    return { issues: [...unique.values()], printed, crash };
}

/** Merges the two streams: problems normally arrive on stderr, `print` output on stdout. */
export function parseRunStreams(stdout: string, stderr: string): ParsedRunOutput {
    const out = parseGodotOutput(stdout);
    const err = parseGodotOutput(stderr);
    return {
        issues: [...err.issues, ...out.issues],
        printed: [...out.printed, ...err.printed],
        crash: err.crash ?? out.crash
    };
}

function clip(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 4).trimEnd()} ...` : text;
}

function describeIssue(issue: GodotIssue): string {
    const where = issue.location ? ` at ${issue.location}${issue.function ? ` in ${issue.function}()` : ''}` : '';
    const callers = issue.callers.length > 0 ? ` [called from ${issue.callers.slice(0, 3).join(' <- ')}]` : '';
    const repeat = issue.count > 1 ? ` (x${issue.count})` : '';
    return `${issue.label}${where}: ${clip(issue.message, 320)}${callers}${repeat}`;
}

function collapseRepeats(lines: string[]): string[] {
    const collapsed: Array<{ line: string; count: number }> = [];
    for (const line of lines) {
        const previous = collapsed[collapsed.length - 1];
        if (previous?.line === line) {
            previous.count++;
        } else {
            collapsed.push({ line, count: 1 });
        }
    }
    return collapsed.map(entry => (entry.count > 1 ? `${entry.line} (x${entry.count})` : entry.line));
}

export const RUN_REPORT_LIMIT = 4000;

/**
 * Builds the text the model sees: `headline` (how the run went), then distinct errors, then
 * warnings, then the tail of what the game printed. Always at most `maxChars` long; when
 * problems are left out it says how many.
 */
export function formatRunReport(headline: string, parsed: ParsedRunOutput, maxChars = RUN_REPORT_LIMIT): string {
    const errors = parsed.issues.filter(issue => issue.severity === 'error');
    const warnings = parsed.issues.filter(issue => issue.severity === 'warning');
    const tally = (name: string, issues: GodotIssue[]): string => {
        const total = issues.reduce((sum, issue) => sum + issue.count, 0);
        return `${name}: ${total}${total > issues.length ? ` (${issues.length} distinct)` : ''}.`;
    };

    const lines = [headline];
    if (parsed.crash) {
        lines.push(`The engine CRASHED (${parsed.crash}).`);
    }
    lines.push(parsed.issues.length === 0
        ? 'No errors or warnings were printed.'
        : `${tally('Errors', errors)} ${tally('Warnings', warnings)}`);

    const printed = collapseRepeats(parsed.printed);
    const tail = printed.slice(-12).map(line => `  ${clip(line, 200)}`);
    const shownCount = tail.length === printed.length ? `${tail.length} lines` : `last ${tail.length} of ${printed.length} lines`;
    // The print tail may use up to a quarter of the report; problems get the rest.
    let printedText = tail.length === 0 ? '' : [`\n\nPrinted by the game (${shownCount}):`, ...tail].join('\n');
    if (printedText.length > maxChars / 4) {
        printedText = `${printedText.slice(0, Math.floor(maxChars / 4) - 6)} [...]`;
    }

    let room = maxChars - lines.join('\n').length - printedText.length - 120;
    for (const [title, issues] of [['Errors', errors], ['Warnings', warnings]] as const) {
        if (issues.length === 0) {
            continue;
        }
        const block = ['', `${title}:`];
        let shown = 0;
        for (const issue of issues) {
            const entry = `${shown + 1}. ${describeIssue(issue)}`;
            if (entry.length + 1 > room) {
                break;
            }
            block.push(entry);
            room -= entry.length + 1;
            shown++;
        }
        if (shown < issues.length) {
            block.push(`... ${issues.length - shown} more distinct ${title.toLowerCase()} not shown${title === 'Errors' ? ' (the first ones are usually the cause)' : ''}.`);
        }
        room -= 80;
        lines.push(...block);
    }
    const report = lines.join('\n') + printedText;
    return report.length > maxChars ? `${report.slice(0, maxChars - 6)} [...]` : report;
}
