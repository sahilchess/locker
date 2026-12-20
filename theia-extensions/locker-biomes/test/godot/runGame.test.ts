// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { RUN_REPORT_LIMIT, importReason, runGame } from '../../src/node/godot/index.js';
import { runProcess } from '../../src/node/godot/process.js';
import { SECRET_MARKER, copyFixture, godot, needsGodot, plantSecretMarker, removeTempDirs, tempDir } from './helpers.js';

after(removeTempDirs);

const notWindows = process.platform === 'win32' ? 'uses sh' : false;

test('runProcess captures output and exit code', { skip: notWindows }, async () => {
    const result = await runProcess('sh', ['-c', 'echo out; echo err >&2; exit 3'], { timeoutMs: 10_000 });
    assert.equal(result.stdout, 'out\n');
    assert.equal(result.stderr, 'err\n');
    assert.equal(result.exitCode, 3);
    assert.equal(result.timedOut, false);
    assert.equal(result.outputTruncated, false);
});

test('runProcess gives the process the given environment and nothing from process.env', { skip: notWindows }, async t => {
    t.after(plantSecretMarker());
    const script = `echo "\${${SECRET_MARKER}:+set}|$ONLY_IN_CALL|\${HOME:+set}"`;
    const given = await runProcess('sh', ['-c', script], { timeoutMs: 10_000, env: { PATH: process.env.PATH, ONLY_IN_CALL: 'yes' } });
    assert.equal(given.stdout, '|yes|\n');
    // Without `env` the process gets the environment of this one, as before.
    const inherited = await runProcess('sh', ['-c', script], { timeoutMs: 10_000 });
    assert.equal(inherited.stdout, `set||${process.env.HOME ? 'set' : ''}\n`);
});

test('runProcess kills the whole process tree at the time limit', { skip: notWindows }, async () => {
    const started = Date.now();
    // The grandchild keeps the pipe open: only killing the group lets this return quickly.
    const result = await runProcess('sh', ['-c', 'sleep 30 & echo started; wait'], { timeoutMs: 300 });
    assert.equal(result.timedOut, true);
    assert.equal(result.stdout, 'started\n');
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
});

test('runProcess stops on abort, reports a missing program, and bounds huge output', { skip: notWindows }, async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 100);
    const aborted = await runProcess('sh', ['-c', 'sleep 30'], { timeoutMs: 20_000, signal: controller.signal });
    assert.equal(aborted.aborted, true);
    assert.equal(aborted.timedOut, false);
    assert.equal((await runProcess('sh', ['-c', 'echo never'], { timeoutMs: 1000, signal: controller.signal })).stdout, '');

    const missing = await runProcess('/nonexistent/godot-binary', ['--version'], { timeoutMs: 1000 });
    assert.match(missing.spawnError ?? '', /ENOENT/);

    const noisy = await runProcess('sh', ['-c', 'i=0; while [ $i -lt 3000 ]; do echo "line $i of noisy output"; i=$((i+1)); done'], { timeoutMs: 20_000, maxOutputChars: 2000 });
    assert.equal(noisy.outputTruncated, true);
    assert.ok(noisy.stdout.length < 2200, `kept ${noisy.stdout.length} characters`);
    assert.match(noisy.stdout, /^line 0 of noisy output\n/);
    assert.match(noisy.stdout, /characters dropped/);
    assert.match(noisy.stdout, /line 2999 of noisy output\n$/);
});

test('importReason spots projects that Godot has not imported yet', async () => {
    const project = await copyFixture();
    assert.match(await importReason(project) ?? '', /not been opened in Godot yet/);

    await fs.mkdir(path.join(project, '.godot'));
    assert.equal(await importReason(project), undefined, 'no assets and no class_name scripts: nothing to import');

    await fs.writeFile(path.join(project, 'scripts', 'helper.gd'), '## Docs first.\nclass_name JumpHelper\nextends RefCounted\n');
    assert.match(await importReason(project) ?? '', /script class JumpHelper \(scripts\/helper\.gd\) is not registered yet/);
    await fs.writeFile(path.join(project, '.godot', 'global_script_class_cache.cfg'),
        'list=[{\n"base": &"RefCounted",\n"class": &"JumpHelper",\n"language": &"GDScript",\n"path": "res://scripts/helper.gd"\n}]\n');
    assert.equal(await importReason(project), undefined);

    await fs.writeFile(path.join(project, 'icon.png'), 'not really a png');
    assert.match(await importReason(project) ?? '', /icon\.png has not been imported yet/);
    await fs.writeFile(path.join(project, 'icon.png.import'), '[remap]\n');
    assert.equal(await importReason(project), undefined);

    // Folders Godot ignores are ignored here too.
    await fs.mkdir(path.join(project, 'raw-art'));
    await fs.writeFile(path.join(project, 'raw-art', '.gdignore'), '');
    await fs.writeFile(path.join(project, 'raw-art', 'sketch.png'), 'x');
    assert.equal(await importReason(project), undefined);
});

describe('running the fixture with the installed Godot', { skip: needsGodot }, () => {
    let project: string;
    let playerScript: string;
    let original: string;

    before(async () => {
        project = await copyFixture();
        playerScript = path.join(project, 'scripts', 'player.gd');
        original = await fs.readFile(playerScript, 'utf8');
    });

    test('a clean project starts and reports no problems', { timeout: 300_000 }, async () => {
        const result = await runGame({ projectDir: project, executable: godot!, seconds: 3 });
        assert.equal(result.started, true, result.report);
        assert.equal(result.exitCode, 0, result.report);
        assert.equal(result.timedOut, false);
        assert.deepEqual(result.issues, [], result.report);
        assert.match(result.report, /^Ran the main scene with Godot \d+\.\d+(\.\d+)? headless for 180 frames \(3 s of game time at 60 fps, no input pressed\) in [\d.]+ s; exit code 0\./);
        assert.match(result.report, /Ran Godot's import step first \([\d.]+ s\) because the project has not been opened in Godot yet/);
        assert.match(result.report, /No errors or warnings were printed\./);
        // The import step is what creates the project cache, exactly as opening the editor would.
        assert.ok((await fs.stat(path.join(project, '.godot'))).isDirectory());
    });

    test('a runtime error is reported once, with its script line', { timeout: 120_000 }, async () => {
        await fs.writeFile(playerScript, original.replace('\tmove_and_slide()\n', '\tmove_and_slide()\n\tvar ghost: Node = get_node_or_null("Ghost")\n\tghost.queue_free()\n'));
        const line = (await fs.readFile(playerScript, 'utf8')).split('\n').findIndex(text => text.includes('ghost.queue_free()')) + 1;
        try {
            const result = await runGame({ projectDir: project, executable: godot!, seconds: 2 });
            assert.equal(result.started, true, result.report);
            assert.equal(result.issues.length, 1, result.report);
            const [issue] = result.issues;
            assert.equal(issue.label, 'SCRIPT ERROR');
            assert.equal(issue.location, `res://scripts/player.gd:${line}`);
            assert.equal(issue.function, '_physics_process');
            assert.match(issue.message, /queue_free.*null/);
            assert.ok(issue.count > 50, `seen ${issue.count} times`);
            assert.doesNotMatch(result.report, /import step/, 'the project is imported already');
            assert.match(result.report, new RegExp(`1\\. SCRIPT ERROR at res://scripts/player\\.gd:${line} in _physics_process\\(\\): .*\\(x\\d+\\)`));
            assert.ok(result.report.length <= RUN_REPORT_LIMIT);
        } finally {
            await fs.writeFile(playerScript, original);
        }
    });

    test('a script that does not parse is reported with its line', { timeout: 120_000 }, async () => {
        await fs.writeFile(playerScript, original.replace('\tmove_and_slide()\n', '\tmove_and_slide(\n'));
        try {
            const result = await runGame({ projectDir: project, executable: godot!, seconds: 1, scene: 'res://scenes/player.tscn' });
            const parseError = result.issues.find(issue => issue.message.startsWith('Parse Error'));
            assert.ok(parseError, result.report);
            assert.match(parseError.location ?? '', /^res:\/\/scripts\/player\.gd:\d+$/);
            assert.match(result.report, /^Ran res:\/\/scenes\/player\.tscn with Godot/);
        } finally {
            await fs.writeFile(playerScript, original);
        }
    });

    test('a scene that does not exist means the game did not start', { timeout: 120_000 }, async () => {
        const result = await runGame({ projectDir: project, executable: godot!, seconds: 1, scene: 'res://scenes/nowhere.tscn' });
        assert.equal(result.started, false, result.report);
        assert.equal(result.exitCode, 1);
        assert.match(result.report, /^Godot exited with code 1 after [\d.]+ s while running res:\/\/scenes\/nowhere\.tscn/);
        assert.match(result.report, /Failed loading scene: res:\/\/scenes\/nowhere\.tscn/);
    });

    test('an aborted run returns promptly', { timeout: 60_000 }, async () => {
        const controller = new AbortController();
        controller.abort();
        const started = Date.now();
        const result = await runGame({ projectDir: project, executable: godot!, signal: controller.signal });
        assert.equal(result.aborted, true);
        assert.match(result.report, /was cancelled/);
        assert.ok(Date.now() - started < 10_000);
    });

    test('aborting mid-run stops Godot and leaves no process behind', { skip: notWindows, timeout: 60_000 }, async () => {
        const mainScript = path.join(project, 'scripts', 'main.gd');
        const mainOriginal = await fs.readFile(mainScript, 'utf8');
        // 40 ms per frame makes the requested 7200 frames last minutes, so the run is still going when aborted.
        await fs.writeFile(mainScript, `${mainOriginal}\n\nfunc _process(_delta: float) -> void:\n\tOS.delay_msec(40)\n`);
        try {
            const controller = new AbortController();
            setTimeout(() => controller.abort(), 1500);
            const started = Date.now();
            const result = await runGame({ projectDir: project, executable: godot!, seconds: 120, signal: controller.signal });
            assert.equal(result.aborted, true, result.report);
            assert.ok(Date.now() - started < 8000, `took ${Date.now() - started} ms`);
            assert.match(result.report, /was cancelled after/);
            // With Flatpak, killing only `flatpak run` would leave the sandboxed engine running.
            const processes = await runProcess('ps', ['-eo', 'args'], { timeoutMs: 10_000 });
            assert.ok(!processes.stdout.includes(project), 'a Godot process for the project is still running');
        } finally {
            await fs.writeFile(mainScript, mainOriginal);
        }
    });

    test('refuses to drive Godot 3', { skip: notWindows }, async () => {
        const bin = await tempDir();
        const godot3 = path.join(bin, 'godot');
        await fs.writeFile(godot3, '#!/bin/sh\necho "3.5.1.stable.official.6fed1ffa3"\n', { mode: 0o755 });
        const result = await runGame({ projectDir: project, executable: { command: godot3, baseArgs: [], source: 'configured' } });
        assert.equal(result.started, false);
        assert.match(result.report, /^Nothing was run: this tool drives Godot 4 or newer, but the installed Godot is 3\.5\.1\./);
    });

    test('a folder that is not a project does not count as started', { timeout: 120_000 }, async () => {
        for (const folder of [await tempDir(), path.join(await tempDir(), 'missing')]) {
            const result = await runGame({ projectDir: folder, executable: godot!, seconds: 1 });
            assert.equal(result.started, false, result.report);
            assert.match(result.report, /^Nothing was run: .* has no project\.godot/);
        }
    });
});
