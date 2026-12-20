/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { structuredPatch } from 'diff';

export type DiffLineKind = 'add' | 'remove' | 'context';

export interface DiffLine {
    kind: DiffLineKind;
    text: string;
    /** 1-based line number in the old text. Missing for added lines. */
    oldNumber?: number;
    /** 1-based line number in the new text. Missing for removed lines. */
    newNumber?: number;
}

/** A run of changed lines with a few unchanged lines around it. */
export interface DiffHunk {
    oldStart: number;
    newStart: number;
    lines: DiffLine[];
}

export interface LineDiff {
    /** Lines only in the new text. Always counts the whole change, even when `hunks` is cut short. */
    added: number;
    /** Lines only in the old text. */
    removed: number;
    hunks: DiffHunk[];
    /** Lines left out of `hunks` to keep a preview small. */
    hiddenLines: number;
    /** True when the texts were too different to compare line by line, so every old line counts as removed and every new line as added. */
    coarse: boolean;
}

export interface LineDiffOptions {
    /** Unchanged lines to keep around each change. Default 3. */
    context?: number;
    /** The most lines to keep in `hunks`. Default: no limit. */
    maxLines?: number;
    /** How hard to try before giving up and reporting a coarse diff. Default 4000 edits. */
    maxEditLength?: number;
}

const DEFAULT_CONTEXT = 3;
const DEFAULT_MAX_EDIT_LENGTH = 4000;
const NO_NEWLINE_MARKER = '\\';

/** Compares two texts line by line. */
export function diffTexts(before: string, after: string, options: LineDiffOptions = {}): LineDiff {
    const context = Math.max(0, options.context ?? DEFAULT_CONTEXT);
    const maxLines = options.maxLines === undefined ? Number.POSITIVE_INFINITY : Math.max(0, options.maxLines);
    if (before === after) {
        return { added: 0, removed: 0, hunks: [], hiddenLines: 0, coarse: false };
    }
    // The library returns nothing when it hits `maxEditLength`, although its types do not say so.
    const patch = structuredPatch('', '', before, after, '', '', {
        context,
        maxEditLength: options.maxEditLength ?? DEFAULT_MAX_EDIT_LENGTH
    }) as ReturnType<typeof structuredPatch> | undefined;
    const hunks = patch ? patch.hunks.map(hunk => toHunk(hunk.oldStart, hunk.newStart, hunk.lines)) : [wholeFileHunk(before, after)];
    let added = 0;
    let removed = 0;
    for (const hunk of hunks) {
        for (const line of hunk.lines) {
            if (line.kind === 'add') {
                added++;
            } else if (line.kind === 'remove') {
                removed++;
            }
        }
    }
    const { kept, hiddenLines } = limitLines(hunks, maxLines);
    return { added, removed, hunks: kept, hiddenLines, coarse: !patch };
}

/** Just the counts, for labels like "+14 −2". */
export function countChangedLines(before: string, after: string): { added: number; removed: number } {
    const { added, removed } = diffTexts(before, after, { context: 0, maxLines: 0 });
    return { added, removed };
}

/** "+14 −2", "+3" or "−1". Empty when nothing changed. */
export function formatChangeCounts(added: number, removed: number): string {
    const parts: string[] = [];
    if (added > 0) {
        parts.push(`+${added}`);
    }
    if (removed > 0) {
        parts.push(`\u2212${removed}`);
    }
    return parts.join(' ');
}

/** Splits a text into lines without inventing an empty last line for a trailing line break. */
export function splitLines(text: string): string[] {
    if (text === '') {
        return [];
    }
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') {
        lines.pop();
    }
    return lines;
}

function toHunk(oldStart: number, newStart: number, rawLines: readonly string[]): DiffHunk {
    const lines: DiffLine[] = [];
    let oldNumber = oldStart;
    let newNumber = newStart;
    for (const raw of rawLines) {
        const marker = raw.charAt(0);
        const text = stripCarriageReturn(raw.slice(1));
        if (marker === '+') {
            lines.push({ kind: 'add', text, newNumber: newNumber++ });
        } else if (marker === '-') {
            lines.push({ kind: 'remove', text, oldNumber: oldNumber++ });
        } else if (marker !== NO_NEWLINE_MARKER) {
            lines.push({ kind: 'context', text, oldNumber: oldNumber++, newNumber: newNumber++ });
        }
    }
    return { oldStart, newStart, lines };
}

function wholeFileHunk(before: string, after: string): DiffHunk {
    const lines: DiffLine[] = [];
    splitLines(before).forEach((text, index) => lines.push({ kind: 'remove', text: stripCarriageReturn(text), oldNumber: index + 1 }));
    splitLines(after).forEach((text, index) => lines.push({ kind: 'add', text: stripCarriageReturn(text), newNumber: index + 1 }));
    return { oldStart: 1, newStart: 1, lines };
}

function limitLines(hunks: DiffHunk[], maxLines: number): { kept: DiffHunk[]; hiddenLines: number } {
    const kept: DiffHunk[] = [];
    let room = maxLines;
    let hiddenLines = 0;
    for (const hunk of hunks) {
        if (room <= 0) {
            hiddenLines += hunk.lines.length;
        } else if (hunk.lines.length <= room) {
            kept.push(hunk);
            room -= hunk.lines.length;
        } else {
            kept.push({ ...hunk, lines: hunk.lines.slice(0, room) });
            hiddenLines += hunk.lines.length - room;
            room = 0;
        }
    }
    return { kept, hiddenLines };
}

function stripCarriageReturn(text: string): string {
    return text.endsWith('\r') ? text.slice(0, -1) : text;
}
