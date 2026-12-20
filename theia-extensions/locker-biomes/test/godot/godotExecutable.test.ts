// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import {
    GodotExecutable, describeGodotExecutable, findGodotExecutable, getGodotVersion, godotCommandLine, parseGodotVersion
} from '../../src/node/godot/index.js';
import { godot, needsGodot, plantSecretMarker, recordingGodot, recordingProgram, removeTempDirs, tempDir } from './helpers.js';

after(removeTempDirs);

const notWindows = process.platform === 'win32' ? 'uses a shell script as a stand-in for Godot' : false;

async function fakeGodot(dir: string, name: string, versionLine: string): Promise<string> {
    const file = path.join(dir, name);
    await fs.writeFile(file, `#!/bin/sh\necho "${versionLine}"\n`, { mode: 0o755 });
    return file;
}

test('parses version strings', () => {
    assert.deepEqual(parseGodotVersion('4.7.2.stable.flathub.ed1daf0bf\n'),
        { raw: '4.7.2.stable.flathub.ed1daf0bf', major: 4, minor: 7, patch: 2, status: 'stable', label: '4.7.2' });
    assert.deepEqual(parseGodotVersion('4.3.stable.official.77dcf97d8'),
        { raw: '4.3.stable.official.77dcf97d8', major: 4, minor: 3, patch: 0, status: 'stable', label: '4.3' });
    assert.equal(parseGodotVersion('some warning first\n3.5.1.stable.official.6fed1ffa3\n')?.label, '3.5.1');
    assert.equal(parseGodotVersion('4.4.beta2.mono.official.abc')?.status, 'beta2');
    assert.equal(parseGodotVersion('command not found'), undefined);
    assert.equal(parseGodotVersion(''), undefined);
});

test('prefers the configured path, then PATH', { skip: notWindows }, async () => {
    const binDir = await tempDir();
    const elsewhere = await tempDir();
    const onPath = await fakeGodot(binDir, 'godot4', '4.3.stable.official.77dcf97d8');
    const configured = await fakeGodot(elsewhere, 'my-godot', '4.5.1.stable.custom.123abc');
    const env = { PATH: binDir };

    assert.deepEqual(await findGodotExecutable({ configuredPath: configured, env }), { command: configured, baseArgs: [], source: 'configured' });
    const fromPath = await findGodotExecutable({ env });
    assert.deepEqual(fromPath, { command: onPath, baseArgs: [], source: 'path' });
    // A configured path that does not exist falls back to the search instead of failing.
    assert.deepEqual(await findGodotExecutable({ configuredPath: path.join(elsewhere, 'missing'), env }), fromPath);
    assert.equal(await findGodotExecutable({ env: { PATH: elsewhere + path.delimiter + path.join(elsewhere, 'nope') } }), undefined);

    assert.equal((await getGodotVersion(fromPath!))?.label, '4.3');
    assert.equal((await getGodotVersion({ command: configured, baseArgs: [], source: 'configured' }))?.label, '4.5.1');
    assert.equal(await getGodotVersion({ command: path.join(elsewhere, 'missing'), baseArgs: [], source: 'configured' }), undefined);
});

test('the version and Flatpak probes run with the given environment', { skip: notWindows }, async t => {
    t.after(plantSecretMarker());
    const basePath = process.env.PATH ?? '';

    const withEnv = await recordingGodot();
    assert.equal((await getGodotVersion({ command: withEnv.command, baseArgs: [], source: 'configured' }, { PATH: basePath }))?.label, '4.3');
    assert.deepEqual(await withEnv.calls(), ['|--version']);
    // Without an environment the probe gets the one of this process, as before.
    const withoutEnv = await recordingGodot();
    assert.equal((await getGodotVersion({ command: withoutEnv.command, baseArgs: [], source: 'configured' }))?.label, '4.3');
    assert.deepEqual(await withoutEnv.calls(), ['set|--version']);

    // Only Linux asks Flatpak. This stand-in says yes to every `flatpak info`.
    if (process.platform === 'linux') {
        const flatpak = await recordingProgram('flatpak');
        const found = await findGodotExecutable({ env: { PATH: path.dirname(flatpak.command) } });
        assert.equal(found?.source, 'flatpak');
        assert.equal(found?.command, flatpak.command);
        assert.deepEqual(await flatpak.calls(), ['|info org.godotengine.Godot']);
    }
});

test('builds command lines, granting folders only to a sandboxed Godot', () => {
    const native: GodotExecutable = { command: '/usr/bin/godot', baseArgs: [], source: 'path' };
    assert.deepEqual(godotCommandLine(native, ['--headless', '--version'], ['/tmp/project']),
        { command: '/usr/bin/godot', args: ['--headless', '--version'] });
    assert.equal(describeGodotExecutable(native), '/usr/bin/godot');

    const flatpak: GodotExecutable = {
        command: '/usr/bin/flatpak', baseArgs: ['run', '--die-with-parent', 'org.godotengine.Godot'], source: 'flatpak', flatpakAppId: 'org.godotengine.Godot'
    };
    assert.deepEqual(godotCommandLine(flatpak, ['--path', '/tmp/project'], ['/tmp/project', '/tmp/cache']), {
        command: '/usr/bin/flatpak',
        args: ['run', '--die-with-parent', '--filesystem=/tmp/project', '--filesystem=/tmp/cache', 'org.godotengine.Godot', '--path', '/tmp/project']
    });
    assert.deepEqual(godotCommandLine(flatpak, ['--version']).args, ['run', '--die-with-parent', 'org.godotengine.Godot', '--version']);
    assert.equal(describeGodotExecutable(flatpak), 'flatpak run org.godotengine.Godot');
});

test('reads the version of the installed Godot', { skip: needsGodot, timeout: 60_000 }, async () => {
    const version = await getGodotVersion(godot!);
    assert.ok(version, 'no version reported');
    assert.ok(version.major >= 3, version.raw);
    assert.match(version.label, /^\d+\.\d+(\.\d+)?$/);
});
