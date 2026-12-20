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
import { describeToolCall, formatToolLabel, readArgument, ToolLabelSpec } from './tool-labels.js';

const line = (tool: string, args: unknown, finished = true): string =>
    formatToolLabel(describeToolCall(tool, typeof args === 'string' ? args : JSON.stringify(args)), finished);

test('file tools read as plain sentences', () => {
    assert.equal(line('getFileContent', { file: 'ws/src/main.ts' }), 'Read ws/src/main.ts');
    assert.equal(line('getFileContent', { file: 'ws/src/main.ts' }, false), 'Reading ws/src/main.ts');
    assert.equal(line('getWorkspaceFileList', { path: 'ws/src' }), 'Listed ws/src');
    assert.equal(line('getWorkspaceFileList', {}), 'Listed the project folder');
    assert.equal(line('findFilesByPattern', { pattern: '**/*.java' }), 'Looked for files matching **/*.java');
    assert.equal(line('getFileDiagnostics', { file: 'ws/a.ts' }), 'Checked for problems in ws/a.ts');
});

test('searches are quoted', () => {
    assert.equal(line('searchInWorkspace', { query: 'PIDController' }), 'Searched for \u201cPIDController\u201d');
});

test('the edit tools name the file under any of the accepted argument names', () => {
    assert.equal(line('locker_editFile', { path: 'ws/a.ts', edits: [] }), 'Edited ws/a.ts');
    assert.equal(line('locker_editFile', { file_path: 'ws/a.ts' }, false), 'Editing ws/a.ts');
    assert.equal(line('locker_writeFile', { path: 'ws/new.ts', content: 'x' }), 'Wrote ws/new.ts');
});

test('tools without a target are still a full sentence', () => {
    assert.equal(line('todoWrite', { todos: [] }), 'Updated the plan');
    assert.equal(line('listTasks', '{}'), 'Listed the tasks');
});

test('commands keep only their first line', () => {
    assert.equal(line('shellExecute', { command: 'npm test\nnpm run lint' }), 'Ran npm test \u2026');
});

test('a list of files is its first entry and a count', () => {
    assert.equal(line('context_addFile', { filesToAdd: ['ws/a.ts'] }), 'Added to the chat context: ws/a.ts');
    assert.equal(line('context_addFile', { filesToAdd: ['ws/a.ts', 'ws/b.ts', 'ws/c.ts'] }), 'Added to the chat context: ws/a.ts and 2 more');
});

test('an unknown tool is named as it is', () => {
    assert.equal(line('some_new_tool', { anything: 1 }), 'Used some_new_tool');
    assert.equal(formatToolLabel(describeToolCall(undefined, undefined), false), 'Using a tool');
    assert.equal(describeToolCall('some_new_tool', '{}').icon, 'tools');
});

test('extra labels describe tools that are not built in, and can replace built-in ones', () => {
    const extra = new Map<string, ToolLabelSpec>([
        ['frc_wpilib_api', { done: 'Looked up', doing: 'Looking up', icon: 'book', targetArgument: 'query' }],
        ['getFileContent', { done: 'Opened', doing: 'Opening', icon: 'file', targetArgument: 'file' }]
    ]);
    assert.equal(formatToolLabel(describeToolCall('frc_wpilib_api', '{"query":"PIDController"}', extra), true), 'Looked up PIDController');
    assert.equal(formatToolLabel(describeToolCall('getFileContent', '{"file":"a"}', extra), true), 'Opened a');
});

test('long paths keep their end and long text keeps its start', () => {
    const path = `ws/${'deep/'.repeat(30)}Robot.java`;
    const shortened = describeToolCall('getFileContent', JSON.stringify({ file: path })).target;
    assert.equal(shortened.length, 72);
    assert.ok(shortened.startsWith('\u2026'));
    assert.ok(shortened.endsWith('Robot.java'));
    const query = describeToolCall('searchInWorkspace', JSON.stringify({ query: 'x'.repeat(200) })).target;
    assert.ok(query.startsWith('\u201cxxx'));
    assert.ok(query.endsWith('\u2026\u201d'));
});

test('arguments are readable while they are still streaming in', () => {
    assert.equal(readArgument('{"path":"ws/src/ma', 'path'), 'ws/src/ma');
    assert.equal(readArgument('{"path":"ws/a.ts","content":"line one\\nline', 'path'), 'ws/a.ts');
    assert.equal(readArgument('{"path":"ws/a.ts","content":"line one\\nline', 'content'), 'line one\nline');
    assert.equal(readArgument('{"content":"say \\"hi\\" and', 'content'), 'say "hi" and');
    assert.equal(readArgument('{"content":"caf\\u00e9 \\u00', 'content'), 'caf\u00e9 ');
    assert.equal(readArgument('{"content":"ends in a backslash\\', 'content'), 'ends in a backslash');
    assert.equal(readArgument('{"pa', 'path'), undefined);
    assert.equal(readArgument('{"path": 12', 'path'), undefined);
    assert.equal(line('locker_writeFile', '{"path":"ws/src/new', false), 'Writing ws/src/new');
});

test('reading an argument never throws on odd input', () => {
    assert.equal(readArgument(undefined, 'path'), undefined);
    assert.equal(readArgument('', 'path'), undefined);
    assert.equal(readArgument('null', 'path'), undefined);
    assert.equal(readArgument('[1,2]', 'path'), undefined);
    assert.equal(readArgument('{"path":{"nested":true}}', 'path'), undefined);
    assert.equal(readArgument('{"a.b":"x"}', 'a.b'), 'x');
    assert.equal(readArgument('{"a.b":"x', 'a.b'), 'x');
});
