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
import {
    isEditTool, MAX_WRITE_CHARACTERS, parseEditFileArguments, parseWriteFileArguments, planEdit, planWrite, TextReplacer
} from './edit-plan.js';

/** Exact matching only: enough to test the planning around the real replacer. */
const exactReplacer: TextReplacer = {
    applyReplacements(original, replacements) {
        let updatedContent = original;
        const errors: string[] = [];
        for (const { oldContent, newContent, multiple } of replacements) {
            const count = updatedContent.split(oldContent).length - 1;
            if (multiple ? count === 0 : count !== 1) {
                errors.push(`Expected ${multiple ? 'at least 1 occurrence' : '1 occurrence'} but found ${count}.`);
            } else {
                updatedContent = updatedContent.split(oldContent).join(newContent);
            }
        }
        return { updatedContent: errors.length ? original : updatedContent, errors };
    }
};

test('knows its own tools', () => {
    assert.equal(isEditTool('locker_writeFile'), true);
    assert.equal(isEditTool('locker_editFile'), true);
    assert.equal(isEditTool('getFileContent'), false);
    assert.equal(isEditTool(undefined), false);
});

test('reads write arguments', () => {
    assert.deepEqual(parseWriteFileArguments('{"path":" src/a.ts ","content":"x\\n"}'), { ok: true, value: { path: 'src/a.ts', content: 'x\n' } });
    assert.deepEqual(parseWriteFileArguments('{"path":"a.txt","content":""}'), { ok: true, value: { path: 'a.txt', content: '' } });
});

test('rejects write arguments that are incomplete or still streaming', () => {
    assert.equal(parseWriteFileArguments(undefined).ok, false);
    assert.equal(parseWriteFileArguments('').ok, false);
    assert.equal(parseWriteFileArguments('{"path":"a.ts","cont').ok, false);
    assert.equal(parseWriteFileArguments('{"content":"x"}').ok, false);
    assert.equal(parseWriteFileArguments('{"path":"a.ts"}').ok, false);
    assert.equal(parseWriteFileArguments('["a.ts"]').ok, false);
});

test('reads edit arguments', () => {
    const parsed = parseEditFileArguments(JSON.stringify({ path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c', newText: '', replaceAll: true }] }));
    assert.deepEqual(parsed, { ok: true, value: { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }, { oldText: 'c', newText: '', replaceAll: true }] } });
});

test('accepts the other spellings models use for edit arguments', () => {
    const snake = parseEditFileArguments(JSON.stringify({ file_path: 'a.ts', edits: [{ old_text: 'a', new_text: 'b', replace_all: true }] }));
    assert.deepEqual(snake, { ok: true, value: { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b', replaceAll: true }] } });
    const theia = parseEditFileArguments(JSON.stringify({ path: 'a.ts', replacements: [{ oldContent: 'a', newContent: 'b', multiple: true }] }));
    assert.deepEqual(theia, { ok: true, value: { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b', replaceAll: true }] } });
    const single = parseEditFileArguments(JSON.stringify({ path: 'a.ts', old_string: 'a', new_string: 'b' }));
    assert.deepEqual(single, { ok: true, value: { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] } });
    const asText = parseEditFileArguments(JSON.stringify({ path: 'a.ts', edits: JSON.stringify([{ oldText: 'a', newText: 'b' }]) }));
    assert.deepEqual(asText, { ok: true, value: { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] } });
    const oneObject = parseEditFileArguments(JSON.stringify({ path: 'a.ts', edits: { oldText: 'a', newText: 'b' } }));
    assert.deepEqual(oneObject, { ok: true, value: { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b' }] } });
});

test('rejects edit arguments that cannot be used', () => {
    assert.equal(parseEditFileArguments('{"path":"a.ts"}').ok, false);
    assert.equal(parseEditFileArguments('{"path":"a.ts","edits":[]}').ok, false);
    assert.equal(parseEditFileArguments('{"path":"a.ts","edits":[{"oldText":"a"}]}').ok, false);
    assert.equal(parseEditFileArguments('{"path":"a.ts","edits":["a"]}').ok, false);
    assert.equal(parseEditFileArguments('{"path":"a.ts","edits":"not json"}').ok, false);
    assert.equal(parseEditFileArguments('{"edits":[{"oldText":"a","newText":"b"}]}').ok, false);
});

test('writing a file that does not exist creates it', () => {
    assert.deepEqual(planWrite(undefined, { path: 'a.ts', content: 'x\n' }), { ok: true, change: 'create', before: '', after: 'x\n' });
});

test('writing over a file modifies it, unless nothing would change', () => {
    assert.deepEqual(planWrite('old\n', { path: 'a.ts', content: 'new\n' }), { ok: true, change: 'modify', before: 'old\n', after: 'new\n' });
    assert.deepEqual(planWrite('same\n', { path: 'a.ts', content: 'same\n' }), { ok: true, change: 'none', before: 'same\n', after: 'same\n' });
    assert.deepEqual(planWrite('', { path: 'a.ts', content: 'x' }), { ok: true, change: 'modify', before: '', after: 'x' });
});

test('very large writes are refused', () => {
    const plan = planWrite(undefined, { path: 'a.ts', content: 'x'.repeat(MAX_WRITE_CHARACTERS + 1) });
    assert.equal(plan.ok, false);
});

test('edits are applied in order', () => {
    const plan = planEdit('one two three\n', { path: 'a.ts', edits: [{ oldText: 'one', newText: '1' }, { oldText: 'three', newText: '3' }] }, exactReplacer);
    assert.deepEqual(plan, { ok: true, change: 'modify', before: 'one two three\n', after: '1 two 3\n' });
});

test('replaceAll is passed on to the replacer', () => {
    const plan = planEdit('a a a\n', { path: 'a.ts', edits: [{ oldText: 'a', newText: 'b', replaceAll: true }] }, exactReplacer);
    assert.deepEqual(plan, { ok: true, change: 'modify', before: 'a a a\n', after: 'b b b\n' });
});

test('an edit that does not match changes nothing and says what to do', () => {
    const plan = planEdit('one\n', { path: 'a.ts', edits: [{ oldText: 'two', newText: '2' }] }, exactReplacer);
    assert.equal(plan.ok, false);
    assert.match(plan.ok ? '' : plan.error, /found 0/);
    assert.match(plan.ok ? '' : plan.error, /Nothing was changed/);
});

test('editing a missing file points to the write tool', () => {
    const plan = planEdit(undefined, { path: 'src/new.ts', edits: [{ oldText: 'a', newText: 'b' }] }, exactReplacer);
    assert.equal(plan.ok, false);
    assert.match(plan.ok ? '' : plan.error, /src\/new\.ts does not exist/);
    assert.match(plan.ok ? '' : plan.error, /locker_writeFile/);
});

test('an empty oldText is refused instead of matching everywhere', () => {
    const plan = planEdit('one\n', { path: 'a.ts', edits: [{ oldText: 'one', newText: '1' }, { oldText: '', newText: 'x' }] }, exactReplacer);
    assert.equal(plan.ok, false);
    assert.match(plan.ok ? '' : plan.error, /Edit 2 has an empty "oldText"/);
});

test('an edit that leaves the text as it was is reported as no change', () => {
    const plan = planEdit('one\n', { path: 'a.ts', edits: [{ oldText: 'one', newText: 'one' }] }, exactReplacer);
    assert.deepEqual(plan, { ok: true, change: 'none', before: 'one\n', after: 'one\n' });
});
