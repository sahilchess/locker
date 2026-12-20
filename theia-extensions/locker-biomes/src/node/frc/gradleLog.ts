// SPDX-License-Identifier: MIT

import * as path from 'node:path';

export interface GradleDiagnostic {
    /** Relative to the project root when it is inside it. */
    file: string;
    line: number;
    severity: 'error' | 'warning';
    message: string;
    /** The offending source line as the compiler printed it. */
    codeLine?: string;
    /** Extra compiler lines such as `symbol: class Foo` or `location: class Robot`. */
    details: string[];
}

export interface GradleFailedTest {
    /** As Gradle prints it, e.g. `ArmMathTest > wrapsAngle()`. */
    name: string;
    /** Exception and location, e.g. `org.opentest4j.AssertionFailedError at ArmMathTest.java:15`. */
    detail?: string;
}

export interface GradleLogSummary {
    /** Whether the log contains Gradle's own "BUILD SUCCESSFUL" line. */
    reportedSuccess: boolean;
    failedTasks: string[];
    errors: GradleDiagnostic[];
    warnings: GradleDiagnostic[];
    failedTests: GradleFailedTest[];
    /** Gradle's count line, e.g. `3 tests completed, 2 failed`. */
    testCounts?: string;
    /** The "* What went wrong:" section, without the compiler output Gradle repeats there. */
    whatWentWrong: string[];
}

export interface CondenseOptions {
    /** Whether the build passed (exit code 0). */
    success: boolean;
    /** Makes file paths relative to this folder. */
    projectRoot?: string;
    /** First line of the result, e.g. `BUILD FAILED (exit code 1) in 21s`. A plain one is used when omitted. */
    headline?: string;
    /** Extra messages per failed test, keyed by `Class > method()` (see `readTestFailures`). */
    testMessages?: Map<string, string>;
    /** Upper bound for the result (default 4000). */
    maxChars?: number;
}

export const DEFAULT_BUILD_RESULT_CHARS = 4000;
const MAX_CODE_LINE = 140;
const MAX_WARNINGS_SHOWN = 3;
const TAIL_LINES = 15;

// javac: "/abs/Robot.java:9: error: message"; gcc/clang add a column: "src/Robot.cpp:9:5: error: message".
const DIAGNOSTIC = /^\s*(.+?):(\d+)(?::\d+)?: (error|warning|fatal error): (.*)$/;
const DETAIL = /^\s*(symbol|location|required|found|reason|where)\s*:\s*(.*)$/;
const CARET = /^\s*\^[\s~^]*$/;
const TEST_FAILED = /^(\S.*?) > (.+?) FAILED\s*$/;
const TASK_FAILED = /^> Task (\S+) FAILED\s*$/;

function relativeTo(projectRoot: string | undefined, file: string): string {
    if (!projectRoot || !path.isAbsolute(file)) {
        return file;
    }
    const relative = path.relative(projectRoot, file);
    // Forward slashes on every OS: the agent and the reader see the same path, and both kinds work on Windows.
    return relative && !relative.startsWith('..') && !path.isAbsolute(relative) ? relative.split(path.sep).join('/') : file;
}

/** Pulls the useful facts out of raw `gradlew build` output (stdout and stderr, in any order). */
export function parseGradleLog(log: string, projectRoot?: string): GradleLogSummary {
    const lines = log.split(/\r?\n/);
    const summary: GradleLogSummary = { reportedSuccess: false, failedTasks: [], errors: [], warnings: [], failedTests: [], whatWentWrong: [] };
    // Gradle 9 prints compiler errors twice: live, and again under "What went wrong".
    const seen = new Set<string>();
    let inWhatWentWrong = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const diagnostic = DIAGNOSTIC.exec(line);
        if (diagnostic) {
            const entry: GradleDiagnostic = {
                file: relativeTo(projectRoot, diagnostic[1]),
                line: Number(diagnostic[2]),
                severity: diagnostic[3] === 'warning' ? 'warning' : 'error',
                message: diagnostic[4].trim(),
                details: []
            };
            // The compiler follows up with the source line, a caret line and sometimes "symbol:" style details.
            let next = i + 1;
            if (next < lines.length && lines[next].trim() && !DIAGNOSTIC.test(lines[next]) && !DETAIL.test(lines[next]) && !CARET.test(lines[next])) {
                entry.codeLine = lines[next].trim();
                next++;
            }
            while (next < lines.length && (CARET.test(lines[next]) || DETAIL.test(lines[next]))) {
                const detail = DETAIL.exec(lines[next]);
                if (detail) {
                    entry.details.push(`${detail[1]}: ${detail[2].trim()}`);
                }
                next++;
            }
            i = next - 1;
            const key = `${entry.file}:${entry.line}:${entry.severity}:${entry.message}`;
            if (!seen.has(key)) {
                seen.add(key);
                (entry.severity === 'error' ? summary.errors : summary.warnings).push(entry);
            }
            continue;
        }
        const failedTask = TASK_FAILED.exec(line);
        const failedTest = TEST_FAILED.exec(line);
        if (failedTask) {
            summary.failedTasks.push(failedTask[1]);
        } else if (failedTest) {
            const following = lines[i + 1] ?? '';
            summary.failedTests.push({ name: `${failedTest[1]} > ${failedTest[2]}`, detail: /^\s+\S/.test(following) ? following.trim() : undefined });
        } else if (/^\d+ tests? completed/.test(line)) {
            summary.testCounts = line.trim();
        } else if (/^BUILD SUCCESSFUL/.test(line)) {
            summary.reportedSuccess = true;
        } else if (/^\* What went wrong:/.test(line)) {
            inWhatWentWrong = true;
        } else if (/^\* (Try|Exception is|Get more help)/.test(line)) {
            inWhatWentWrong = false;
        } else if (inWhatWentWrong && line.trim() && !/^\s*\d+ (errors?|warnings?)\s*$/.test(line)) {
            summary.whatWentWrong.push(line.trim());
        }
    }
    return summary;
}

function formatDiagnostic(diagnostic: GradleDiagnostic): string {
    const details = diagnostic.details.length > 0 ? ` (${diagnostic.details.join('; ')})` : '';
    const code = diagnostic.codeLine && diagnostic.codeLine.length <= MAX_CODE_LINE ? `\n    ${diagnostic.codeLine}` : '';
    return `${diagnostic.file}:${diagnostic.line}: ${diagnostic.message}${details}${code}`;
}

function plural(count: number, noun: string): string {
    return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

/**
 * Turns a full Gradle log into a short report: the outcome, then compiler errors as `path:line: message`
 * and failed tests. Never returns the raw log; the result is at most `maxChars` long.
 */
export function condenseGradleLog(log: string, options: CondenseOptions): string {
    const maxChars = options.maxChars ?? DEFAULT_BUILD_RESULT_CHARS;
    const summary = parseGradleLog(log, options.projectRoot);
    const sections: string[] = [options.headline ?? (options.success ? 'BUILD SUCCESSFUL' : 'BUILD FAILED')];
    // Each entry is one unit that is either shown whole or counted as left out.
    const items: string[] = [];

    if (options.success) {
        if (summary.testCounts) {
            sections.push(summary.testCounts);
        }
        if (summary.warnings.length > 0) {
            sections.push(`${plural(summary.warnings.length, 'compiler warning')}${summary.warnings.length > MAX_WARNINGS_SHOWN ? ` (first ${MAX_WARNINGS_SHOWN} shown)` : ''}:`);
            items.push(...summary.warnings.slice(0, MAX_WARNINGS_SHOWN).map(formatDiagnostic));
        }
    } else {
        if (summary.failedTasks.length > 0) {
            sections.push(`Failed task: ${summary.failedTasks.join(', ')}`);
        }
        if (summary.errors.length > 0) {
            sections.push(`${plural(summary.errors.length, 'compiler error')}:`);
            items.push(...summary.errors.map(formatDiagnostic));
        }
        if (summary.failedTests.length > 0) {
            items.push(`${plural(summary.failedTests.length, 'failed test')}${summary.testCounts ? ` (${summary.testCounts})` : ''}:`);
            for (const test of summary.failedTests) {
                const message = options.testMessages ? options.testMessages.get(test.name) : undefined;
                items.push(`${test.name}${test.detail ? `: ${test.detail}` : ''}${message ? `\n    ${message}` : ''}`);
            }
        }
        if (summary.errors.length === 0 && summary.failedTests.length === 0) {
            // Not a compile or test failure (bad build script, missing dependency, ...): Gradle's own explanation is all there is.
            if (summary.whatWentWrong.length > 0) {
                items.push(`What went wrong:\n${summary.whatWentWrong.slice(0, 12).join('\n')}`);
            } else {
                const tail = log.split(/\r?\n/).filter(line => line.trim()).slice(-TAIL_LINES);
                items.push(`No compiler errors or failed tests were recognised. Last lines of the build output:\n${tail.join('\n')}`);
            }
        }
        if (summary.warnings.length > 0) {
            items.push(`(${plural(summary.warnings.length, 'compiler warning')} not shown)`);
        }
    }

    let text = sections.join('\n');
    let omitted = 0;
    const reserve = 80;
    for (const item of items) {
        if (text.length + item.length + 1 <= maxChars - reserve) {
            text += `\n${item}`;
        } else {
            omitted++;
        }
    }
    if (omitted > 0) {
        text += `\n[${omitted} more entries left out to keep this short. Fix these first, then build again.]`;
    }
    return text.length <= maxChars ? text : `${text.slice(0, maxChars - 16).trimEnd()}\n[cut to fit]`;
}
