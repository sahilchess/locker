/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countChangedLines, diffTexts, formatChangeCounts, splitLines } from './line-diff.js';

const numbered = (count: number, prefix = 'line'): string => Array.from({ length: count }, (_, index) => `${prefix} ${index + 1}\n`).join('');

test('identical texts have no changes', () => {
    assert.deepEqual(diffTexts('a\nb\n', 'a\nb\n'), { added: 0, removed: 0, hunks: [], hiddenLines: 0, coarse: false });
});

test('a changed line is one removal and one addition, with line numbers on both sides', () => {
    const diff = diffTexts('one\ntwo\nthree\n', 'one\nTWO\nthree\n');
    assert.equal(diff.added, 1);
    assert.equal(diff.removed, 1);
    assert.equal(diff.coarse, false);
    assert.deepEqual(diff.hunks[0].lines, [
        { kind: 'context', text: 'one', oldNumber: 1, newNumber: 1 },
        { kind: 'remove', text: 'two', oldNumber: 2 },
        { kind: 'add', text: 'TWO', newNumber: 2 },
        { kind: 'context', text: 'three', oldNumber: 3, newNumber: 3 }
    ]);
});

test('a new file is all additions', () => {
    const diff = diffTexts('', 'a\nb\nc\n');
    assert.equal(diff.added, 3);
    assert.equal(diff.removed, 0);
    assert.deepEqual(diff.hunks[0].lines.map(line => line.kind), ['add', 'add', 'add']);
    assert.deepEqual(diff.hunks[0].lines.map(line => line.newNumber), [1, 2, 3]);
});

test('emptying a file is all removals', () => {
    assert.deepEqual(countChangedLines('a\nb\n', ''), { added: 0, removed: 2 });
});

test('far apart changes become separate hunks with the asked amount of context', () => {
    const before = numbered(40);
    const after = before.replace('line 5\n', 'line five\n').replace('line 30\n', 'line thirty\n');
    const diff = diffTexts(before, after, { context: 2 });
    assert.equal(diff.hunks.length, 2);
    assert.equal(diff.hunks[0].oldStart, 3);
    assert.equal(diff.hunks[0].lines.length, 6);
    assert.equal(diff.hunks[1].lines.find(line => line.kind === 'add')?.newNumber, 30);
});

test('the preview can be cut short while the counts still cover everything', () => {
    const diff = diffTexts('', numbered(50), { maxLines: 10 });
    assert.equal(diff.added, 50);
    assert.equal(diff.hunks[0].lines.length, 10);
    assert.equal(diff.hiddenLines, 40);
});

test('maxLines 0 keeps no lines', () => {
    const diff = diffTexts('a\n', 'b\n', { maxLines: 0 });
    assert.deepEqual(diff.hunks, []);
    assert.equal(diff.hiddenLines, 2);
});

test('a missing final line break does not show up as a line', () => {
    const diff = diffTexts('a\nb', 'a\nc');
    assert.deepEqual(diff.hunks[0].lines.map(line => `${line.kind}:${line.text}`), ['context:a', 'remove:b', 'add:c']);
});

test('Windows line endings are not shown in the line text', () => {
    const diff = diffTexts('a\r\nb\r\n', 'a\r\nc\r\n');
    assert.deepEqual(diff.hunks[0].lines.map(line => line.text), ['a', 'b', 'c']);
});

test('texts that are too different fall back to a whole-file change', () => {
    const diff = diffTexts(numbered(300, 'old'), numbered(200, 'new'), { maxEditLength: 20, maxLines: 5 });
    assert.equal(diff.coarse, true);
    assert.equal(diff.removed, 300);
    assert.equal(diff.added, 200);
    assert.equal(diff.hunks[0].lines.length, 5);
    assert.equal(diff.hiddenLines, 495);
});

test('counts are formatted with a real minus sign', () => {
    assert.equal(formatChangeCounts(14, 2), '+14 \u22122');
    assert.equal(formatChangeCounts(3, 0), '+3');
    assert.equal(formatChangeCounts(0, 1), '\u22121');
    assert.equal(formatChangeCounts(0, 0), '');
});

test('splitLines ignores the trailing line break', () => {
    assert.deepEqual(splitLines(''), []);
    assert.deepEqual(splitLines('a\n'), ['a']);
    assert.deepEqual(splitLines('a\n\nb'), ['a', '', 'b']);
});
