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
import { ContentReplacerV2Impl } from '@theia/core/lib/common/content-replacer-v2-impl.js';
import {
    isEditTool, isText, looseLineMatches, MAX_WRITE_CHARACTERS, parseEditFileArguments, parseWriteFileArguments, planEdit, planWrite, TextReplacer,
    unreadableEditCall
} from './edit-plan.js';

/** The replacer the app uses. It settles for a looser match when the exact text is not in the file. */
const realReplacer: TextReplacer = new ContentReplacerV2Impl();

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

test('an edit that only matches loosely, and matches several lines, is refused', () => {
    // The file is indented with tabs, the agent wrote spaces: three lines could be meant.
    const file = 'function a() {\n\treturn value;\n}\nfunction b() {\n\treturn value;\n}\nfunction c() {\n\treturn value;\n}\n';
    const plan = planEdit(file, { path: 'a.ts', edits: [{ oldText: '    return value;', newText: '    return other;' }] }, realReplacer);
    assert.equal(plan.ok, false);
    assert.match(plan.ok ? '' : plan.error, /Edit 1/);
    assert.match(plan.ok ? '' : plan.error, /3 lines match/);
    assert.match(plan.ok ? '' : plan.error, /Nothing was changed/);
});

test('without the check the replacer would change the first of those lines', () => {
    // Why the check above exists. If this ever fails, the replacer got stricter and the check can go.
    const file = '\treturn value;\n\treturn value;\n';
    const { updatedContent, errors } = realReplacer.applyReplacements(file, [{ oldContent: '    return value;', newContent: '    return other;' }]);
    assert.deepEqual(errors, []);
    assert.equal(updatedContent, '\treturn other;\n\treturn value;\n');
});

test('an edit that matches one line loosely is made', () => {
    const file = 'function a() {\n\treturn value;\n}\n';
    const plan = planEdit(file, { path: 'a.ts', edits: [{ oldText: '    return value;', newText: '    return other;' }] }, realReplacer);
    assert.deepEqual(plan, { ok: true, change: 'modify', before: file, after: 'function a() {\n\treturn other;\n}\n' });
});

test('exact text that is there more than once is refused, and replaced everywhere with replaceAll', () => {
    const file = '\treturn value;\n\treturn value;\n';
    const once = planEdit(file, { path: 'a.ts', edits: [{ oldText: '\treturn value;', newText: '\treturn other;' }] }, realReplacer);
    assert.equal(once.ok, false);
    const all = planEdit(file, { path: 'a.ts', edits: [{ oldText: '\treturn value;', newText: '\treturn other;', replaceAll: true }] }, realReplacer);
    assert.deepEqual(all, { ok: true, change: 'modify', before: file, after: '\treturn other;\n\treturn other;\n' });
});

test('replaceAll does not quietly replace only the first loose match', () => {
    const file = '\treturn value;\n\treturn value;\n';
    const plan = planEdit(file, { path: 'a.ts', edits: [{ oldText: '    return value;', newText: '    return other;', replaceAll: true }] }, realReplacer);
    assert.equal(plan.ok, false);
    assert.match(plan.ok ? '' : plan.error, /To replace every one of them/);
});

test('each edit is checked against the text the edits before it left', () => {
    // After the first edit there is one loose match left, so the second edit is clear.
    const file = '\tstart();\n\tstop();\n';
    const plan = planEdit(file, {
        path: 'a.ts', edits: [{ oldText: '\tstart();', newText: '\tbegin();' }, { oldText: 'stop();  ', newText: 'end();' }]
    }, realReplacer);
    assert.deepEqual(plan, { ok: true, change: 'modify', before: file, after: '\tbegin();\n\tend();\n' });
    // An earlier edit can also make a later one unclear.
    const doubled = planEdit('\ta();\n\tb();\n', {
        path: 'a.ts', edits: [{ oldText: '\ta();', newText: '\tb();' }, { oldText: '  b();', newText: '  c();' }]
    }, realReplacer);
    assert.equal(doubled.ok, false);
    assert.match(doubled.ok ? '' : doubled.error, /Edit 2/);
});

test('counts loose line matches only when the text is not there as given', () => {
    assert.equal(looseLineMatches('\ta\n\ta\n', '\ta'), 0);
    assert.equal(looseLineMatches('a\r\nb\r\n', 'a\nb'), 0);
    assert.equal(looseLineMatches('\ta\n  a\n a \nb\n', '    a'), 3);
    assert.equal(looseLineMatches('\ta\nb\n', '    a'), 1);
    assert.equal(looseLineMatches('\ta\n\tb\n\ta\n\tb\n', '  a\n  b'), 0);
    assert.equal(looseLineMatches('a\n', 'zzz'), 0);
});

test('a file that is not text is not edited or overwritten', () => {
    const binary = 'PNG\u0000\u0001\u0002 some text \u0000';
    assert.equal(isText(binary), false);
    assert.equal(isText('plain\ntext \u00e9\n'), true);
    assert.equal(isText(''), true);
    const edit = planEdit(binary, { path: 'logo.png', edits: [{ oldText: 'some text', newText: 'other' }] }, realReplacer);
    assert.equal(edit.ok, false);
    assert.match(edit.ok ? '' : edit.error, /logo\.png is not a text file/);
    const write = planWrite(binary, { path: 'logo.png', content: 'text' });
    assert.equal(write.ok, false);
    assert.match(write.ok ? '' : write.error, /not a text file/);
    // A new file can have any content.
    assert.equal(planWrite(undefined, { path: 'new.txt', content: 'text' }).ok, true);
});

test('a call whose arguments cannot be read is known before anyone is asked to approve it', () => {
    // What a small model really sent: the list of edits as text that is not JSON.
    const broken = JSON.stringify({ path: 'game/player.gd', edits: '[{"oldText": "a", "newText": ' });
    assert.equal(unreadableEditCall('locker_editFile', broken), '"edits" must be a list of { "oldText", "newText" } objects.');
    assert.equal(unreadableEditCall('locker_editFile', JSON.stringify({ path: 'a.ts' })), 'Missing "edits": a list of { "oldText", "newText" } objects.');
    assert.equal(unreadableEditCall('locker_writeFile', JSON.stringify({ path: 'a.ts' })), 'Missing "content": the full text of the file.');
    assert.ok(unreadableEditCall('locker_writeFile', '{"path": "a.ts", "content": "half'));
    assert.ok(unreadableEditCall('locker_editFile', undefined));
});

test('a call that can be read is never waved through, even when it will not match the file', () => {
    assert.equal(unreadableEditCall('locker_editFile', JSON.stringify({ path: 'a.ts', edits: [{ oldText: 'not in the file', newText: 'b' }] })), undefined);
    assert.equal(unreadableEditCall('locker_writeFile', JSON.stringify({ path: 'a.ts', content: '' })), undefined);
    // Only the two edit tools are judged here.
    assert.equal(unreadableEditCall('shellExecute', 'not json'), undefined);
    assert.equal(unreadableEditCall(undefined, 'not json'), undefined);
});
