// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const MAX_MESSAGE_CHARS = 300;

function decodeXml(text: string): string {
    return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
        if (code[0] !== '#') {
            return ENTITIES[code.toLowerCase()] ?? whole;
        }
        const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    });
}

function attribute(tag: string, name: string): string | undefined {
    const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
    return match ? decodeXml(match[1]) : undefined;
}

/** Extracts `SimpleClass > testName()` -> failure message from one JUnit XML report. */
export function parseJUnitFailures(xml: string): Map<string, string> {
    const failures = new Map<string, string>();
    const pattern = /<testcase\b([^>]*)>\s*<(?:failure|error)\b([^>]*)>/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(xml))) {
        const name = attribute(match[1], 'name');
        const className = attribute(match[1], 'classname');
        const message = attribute(match[2], 'message');
        if (name && className && message) {
            const text = message.replace(/\s+/g, ' ').trim();
            // Gradle's console names tests by simple class name, so use the same key.
            failures.set(`${className.split('.').pop()} > ${name}`, text.length > MAX_MESSAGE_CHARS ? `${text.slice(0, MAX_MESSAGE_CHARS)}...` : text);
        }
    }
    return failures;
}

/**
 * Reads the failure messages (e.g. `expected: <90.0> but was: <91.0>`) that Gradle leaves out of its console
 * output, from `build/test-results/<task>/TEST-*.xml` files written at or after `sinceMs`. Never throws.
 */
export async function readTestFailures(projectRoot: string, sinceMs: number): Promise<Map<string, string>> {
    const failures = new Map<string, string>();
    const resultsDir = path.join(projectRoot, 'build', 'test-results');
    try {
        for (const task of await fs.readdir(resultsDir)) {
            const taskDir = path.join(resultsDir, task);
            const files = await fs.readdir(taskDir).catch(() => [] as string[]);
            for (const file of files.filter(name => /^TEST-.*\.xml$/.test(name))) {
                const full = path.join(taskDir, file);
                // Results of an earlier run stay on disk; only this build's files count.
                if ((await fs.stat(full)).mtimeMs >= sinceMs) {
                    parseJUnitFailures(await fs.readFile(full, 'utf8')).forEach((message, name) => failures.set(name, message));
                }
            }
        }
    } catch {
        // No test results (the build failed earlier, or the project has no tests).
    }
    return failures;
}
