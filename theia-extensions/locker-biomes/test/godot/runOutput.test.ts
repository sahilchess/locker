// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RUN_REPORT_LIMIT, formatRunReport, parseGodotOutput, parseRunStreams } from '../../src/node/godot/index.js';
import { readAsset } from './helpers.js';

test('reads a parse error and the errors it causes', async () => {
    const { issues, printed } = parseGodotOutput(await readAsset('parse-error.stderr.txt'));
    assert.deepEqual(printed, []);
    assert.deepEqual(issues.map(issue => [issue.label, issue.location, issue.function, issue.count]), [
        ['SCRIPT ERROR', 'res://scripts/player.gd:34', undefined, 1],
        ['ERROR', undefined, undefined, 1],
        ['SCRIPT ERROR', 'res://scripts/main.gd:12', '_ready', 1]
    ]);
    assert.equal(issues[0].message, 'Parse Error: Expected expression as the function argument.');
    assert.equal(issues[0].severity, 'error');
});

test('finds script locations in backtraces, separates warnings, and counts repeats', async () => {
    const parsed = parseRunStreams(await readAsset('runtime-errors.stdout.txt'), await readAsset('runtime-errors.stderr.txt'));
    assert.deepEqual(parsed.issues.map(issue => [issue.severity, issue.label, issue.location, issue.function, issue.count]), [
        // push_warning and push_error are raised in C++ ("at: push_error (core/...cpp)"); the script line comes from the backtrace.
        ['warning', 'WARNING', 'res://scripts/player.gd:48', '_ready', 1],
        ['error', 'ERROR', 'res://scripts/player.gd:49', '_ready', 1],
        ['error', 'ERROR', 'res://scripts/player.gd:51', '_ready', 1],
        ['error', 'SCRIPT ERROR', 'res://scripts/player.gd:52', '_ready', 1],
        ['error', 'SCRIPT ERROR', 'res://scripts/player.gd:44', '_process', 3]
    ]);
    assert.equal(parsed.issues[2].message, 'Node not found: "DoesNotExist" (relative to "/root/Main/Player").');
    // print() output from stdout, printerr() from stderr; the engine banner is dropped.
    assert.deepEqual(parsed.printed, ['hello from player 0', 'hello from player 1', 'hello from player 2', 'printerr line']);
    assert.equal(parsed.crash, undefined);

    const report = formatRunReport('Ran the game.', parsed);
    assert.equal(report, [
        'Ran the game.',
        'Errors: 6 (4 distinct). Warnings: 1.',
        '',
        'Errors:',
        '1. ERROR at res://scripts/player.gd:49 in _ready(): custom error from _ready',
        '2. ERROR at res://scripts/player.gd:51 in _ready(): Node not found: "DoesNotExist" (relative to "/root/Main/Player").',
        '3. SCRIPT ERROR at res://scripts/player.gd:52 in _ready(): Invalid call. Nonexistent function \'no_such_method (via call)\' in base \'CharacterBody2D (player.gd)\'.',
        '4. SCRIPT ERROR at res://scripts/player.gd:44 in _process(): Cannot call method \'queue_free\' on a null value. (x3)',
        '',
        'Warnings:',
        '1. WARNING at res://scripts/player.gd:48 in _ready(): custom warning from _ready',
        '',
        'Printed by the game (4 lines):',
        '  hello from player 0',
        '  hello from player 1',
        '  hello from player 2',
        '  printerr line'
    ].join('\n'));
});

test('handles engine errors without a script location, and locations inside the message', async () => {
    const { issues } = parseGodotOutput(await readAsset('missing-resources.stderr.txt'));
    const first = issues[0];
    assert.equal(first.message, 'Attempt to open script \'res://scripts/gamestate.gd\' resulted in error \'File not found\'.');
    assert.equal(first.location, undefined);
    assert.equal(first.count, 2);
    const sceneError = issues.find(issue => issue.message.includes('[ext_resource] referenced non-existent resource'));
    assert.equal(sceneError?.location, 'res://scenes/main.tscn:57');
    assert.equal(issues.filter(issue => issue.severity === 'warning').length, 1);
    assert.equal(issues.find(issue => issue.function === '@implicit_ready')?.location, 'res://scripts/main.gd:4');
    assert.match(formatRunReport('x', { issues, printed: [] }), /^1\. ERROR: Attempt to open script/m);
});

test('keeps the callers of a nested error', async () => {
    const parsed = parseGodotOutput(await readAsset('nested-calls.stderr.txt'));
    assert.equal(parsed.issues.length, 2);
    assert.equal(parsed.issues[0].location, 'res://scripts/game_state.gd:29');
    assert.equal(parsed.issues[0].function, '_inner');
    assert.deepEqual(parsed.issues[0].callers, ['_outer (res://scripts/game_state.gd:25)', '_ready (res://scripts/game_state.gd:20)']);
    assert.deepEqual(parsed.issues[1].callers, []);
    assert.match(formatRunReport('x', parsed),
        /Out of bounds get index '5' \(on base: 'Array'\) \[called from _outer \(res:\/\/scripts\/game_state\.gd:25\) <- _ready \(res:\/\/scripts\/game_state\.gd:20\)\]/);
    assert.match(formatRunReport('x', parsed), /Assertion failed: coins should be 99/);
});

test('reports an engine crash without dumping the native backtrace', async () => {
    const parsed = parseGodotOutput(await readAsset('crash.stderr.txt'));
    assert.equal(parsed.crash, 'signal 4 at _process (res://scripts/game_state.gd:21)');
    assert.equal(parsed.issues.length, 1);
    assert.deepEqual(parsed.printed, []);
    const report = formatRunReport('Godot exited with code 134.', parsed);
    assert.match(report, /The engine CRASHED \(signal 4 at _process \(res:\/\/scripts\/game_state\.gd:21\)\)\./);
    assert.doesNotMatch(report, /libc|godot-bin|END OF/);
});

test('understands older and decorated output', () => {
    const parsed = parseGodotOutput([
        '\u001b[1;31mERROR:\u001b[0m with colours',
        '\u001b[0;90m   at: thing (core/thing.cpp:10)\u001b[0m',
        'USER SCRIPT ERROR: Invalid call from 4.2.',
        '          at: _ready (res://old.gd:7)',
        'USER WARNING: old style warning',
        '   at: push_warning (core/variant/variant_utility.cpp:1112)',
        '====================',
        'a separator the game printed itself',
        'OpenGL API 4.6 (Core Profile) Mesa - Compatibility - Using Device: Intel - Mesa Intel(R) Graphics',
        'Godot Engine v4.2.2.stable.official.15073afe3 - https://godotengine.org'
    ].join('\r\n'));
    assert.deepEqual(parsed.issues.map(issue => [issue.label, issue.message, issue.location]), [
        ['ERROR', 'with colours', undefined],
        ['SCRIPT ERROR', 'Invalid call from 4.2.', 'res://old.gd:7'],
        ['WARNING', 'old style warning', undefined]
    ]);
    assert.deepEqual(parsed.printed, ['====================', 'a separator the game printed itself']);
    assert.equal(parsed.crash, undefined);
});

test('says so when nothing went wrong', () => {
    const report = formatRunReport('Ran fine.', parseRunStreams('Godot Engine v4.7.2.stable - https://godotengine.org\n\n', ''));
    assert.equal(report, 'Ran fine.\nNo errors or warnings were printed.');
});

test('never exceeds the size limit, however noisy the run', () => {
    const lines: string[] = [];
    for (let i = 0; i < 400; i++) {
        lines.push(`SCRIPT ERROR: Problem number ${i}: ${'details '.repeat(30)}`, `          at: _process (res://scripts/file_${i}.gd:${i + 1})`);
        lines.push(`WARNING: Warning number ${i}`, '     at: push_warning (core/variant/variant_utility.cpp:1033)');
        lines.push(`frame ${i} ${'x'.repeat(500)}`);
    }
    for (let i = 0; i < 5000; i++) {
        lines.push('SCRIPT ERROR: Same every frame.', '          at: _process (res://scripts/loop.gd:3)');
    }
    const parsed = parseGodotOutput(lines.join('\n'));
    assert.equal(parsed.issues.length, 801);
    assert.equal(parsed.issues[parsed.issues.length - 1].count, 5000);

    const report = formatRunReport('Headline.', parsed);
    assert.ok(report.length <= RUN_REPORT_LIMIT, `report is ${report.length} characters`);
    assert.match(report, /Errors: 5400 \(401 distinct\)\. Warnings: 400\./);
    assert.match(report, /^1\. SCRIPT ERROR at res:\/\/scripts\/file_0\.gd:1 in _process\(\): Problem number 0/m);
    assert.match(report, /\.\.\. \d+ more distinct errors not shown \(the first ones are usually the cause\)\./);
    assert.match(report, /\.\.\. \d+ more distinct warnings not shown\./);
    assert.match(report, /Printed by the game \(last 12 of 400 lines\):/);

    const small = formatRunReport('Headline.', parsed, 600);
    assert.ok(small.length <= 600, `small report is ${small.length} characters`);
});
