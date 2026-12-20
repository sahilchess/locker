// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { detectGodotProject, findGodotProjectDirs, formatProjectInfo, parseProjectGodot } from '../../src/node/godot/index.js';
import { fixtureDir, removeTempDirs, tempDir } from './helpers.js';

after(removeTempDirs);

test('reads the fixture project', async () => {
    const info = await detectGodotProject(fixtureDir);
    assert.ok(info);
    assert.equal(info.projectDir, fixtureDir);
    assert.equal(info.name, 'Locker Fixture Platformer');
    assert.equal(info.configVersion, 5);
    assert.equal(info.godotVersion, '4.7');
    assert.deepEqual(info.features, ['4.7', 'GL Compatibility']);
    assert.equal(info.mainScene, 'res://scenes/main.tscn');
    assert.equal(info.renderer, 'gl_compatibility');
    assert.deepEqual(info.autoloads, [{ name: 'GameState', path: 'res://scripts/game_state.gd', singleton: true }]);
    assert.deepEqual(info.inputActions, [
        { name: 'move_left', events: ['Key A', 'Key Left'] },
        { name: 'move_right', events: ['Key D', 'Key Right'] },
        { name: 'jump', events: ['Key Space', 'Key Up'] }
    ]);
    assert.deepEqual(info.scenes, ['res://scenes/main.tscn', 'res://scenes/player.tscn']);
    assert.deepEqual(info.scripts, ['res://scripts/game_state.gd', 'res://scripts/main.gd', 'res://scripts/player.gd']);
    assert.deepEqual(info.otherProjectDirs, []);

    const text = formatProjectInfo(info, fixtureDir, '4.7.2 (godot)');
    assert.match(text, /Godot project: Locker Fixture Platformer/);
    assert.match(text, /Project Godot version: 4\.7/);
    assert.match(text, /Installed Godot: 4\.7\.2 \(godot\)/);
    assert.match(text, /jump \[Key Space, Key Up\]/);
    assert.match(text, /GameState -> res:\/\/scripts\/game_state\.gd/);
});

test('finds a project one folder below the workspace root, and reports extra ones', async () => {
    const workspace = await tempDir();
    await fs.mkdir(path.join(workspace, 'game'));
    await fs.mkdir(path.join(workspace, 'prototype'));
    await fs.mkdir(path.join(workspace, 'a', 'too-deep'), { recursive: true });
    await fs.copyFile(path.join(fixtureDir, 'project.godot'), path.join(workspace, 'game', 'project.godot'));
    await fs.writeFile(path.join(workspace, 'prototype', 'project.godot'), 'config_version=5\n');
    await fs.writeFile(path.join(workspace, 'a', 'too-deep', 'project.godot'), 'config_version=5\n');

    assert.deepEqual(await findGodotProjectDirs(workspace), [path.join(workspace, 'game'), path.join(workspace, 'prototype')]);
    const info = await detectGodotProject(workspace);
    assert.equal(info?.projectDir, path.join(workspace, 'game'));
    assert.equal(info?.name, 'Locker Fixture Platformer');
    assert.deepEqual(info?.otherProjectDirs, [path.join(workspace, 'prototype')]);
    assert.match(formatProjectInfo(info!, workspace), /Project folder: game\/ \(inside the workspace\)/);
    // The game has a name, but paths for the file tools start with the folder that is open.
    const folder = `${path.basename(workspace)}/game`;
    assert.ok(formatProjectInfo(info!, workspace).includes(`File paths: for the file tools, "res://" is "${folder}/", so res://project.godot is "${folder}/project.godot"`));
});

test('returns undefined when there is no project', async () => {
    assert.equal(await detectGodotProject(await tempDir()), undefined);
    assert.equal(await detectGodotProject(path.join(await tempDir(), 'does-not-exist')), undefined);
});

test('resolves uid:// references through scene headers and .uid sidecar files', async () => {
    const project = await tempDir();
    await fs.mkdir(path.join(project, 'levels'));
    await fs.writeFile(path.join(project, 'project.godot'), [
        'config_version=5',
        '[application]',
        'config/name="Uid Game"',
        'run/main_scene="uid://bmainscene01"',
        'config/features=PackedStringArray("4.4", "Forward Plus")',
        '[autoload]',
        'Events="*uid://cevents0001"',
        'Loader="res://loader.gd"'
    ].join('\n'));
    await fs.writeFile(path.join(project, 'levels', 'intro.tscn'), '[gd_scene format=3 uid="uid://bmainscene01"]\n\n[node name="Intro" type="Node2D"]\n');
    await fs.writeFile(path.join(project, 'levels', 'other.tscn'), '[gd_scene format=3 uid="uid://bsomethingelse"]\n\n[node name="Other" type="Node2D"]\n');
    await fs.writeFile(path.join(project, 'events.gd'), 'extends Node\n');
    await fs.writeFile(path.join(project, 'events.gd.uid'), 'uid://cevents0001\n');

    const info = await detectGodotProject(project);
    assert.equal(info?.mainScene, 'res://levels/intro.tscn');
    assert.deepEqual(info?.autoloads, [
        { name: 'Events', path: 'res://events.gd', singleton: true },
        { name: 'Loader', path: 'res://loader.gd', singleton: false }
    ]);
});

test('parses values that span lines or contain brackets and quotes', () => {
    const settings = parseProjectGodot([
        '\uFEFF; comment line',
        'config_version=5\r',
        '',
        '[application]\r',
        'config/name="Brackets ] and \\"quotes\\" = fun"',
        'config/description="first line',
        'second line"',
        'config/features=PackedStringArray("4.3",',
        '  "Mobile")',
        '[input]',
        'shoot={',
        '"deadzone": 0.5,',
        '"events": [Object(InputEventMouseButton,"button_index":1,"pressed":false)',
        ', Object(InputEventJoypadButton,"button_index":0)',
        ', Object(InputEventJoypadMotion,"axis":1,"axis_value":-1.0)',
        ', Object(InputEventKey,"keycode":4194309,"physical_keycode":0)]',
        '}',
        'empty_action={"deadzone": 0.5, "events": []}'
    ].join('\n'));
    assert.equal(settings.name, 'Brackets ] and "quotes" = fun');
    assert.equal(settings.description, 'first line\nsecond line');
    assert.equal(settings.godotVersion, '4.3');
    assert.deepEqual(settings.inputActions, [
        { name: 'shoot', events: ['Mouse Left', 'Joypad Button 0', 'Joypad Axis 1-', 'Key Enter'] },
        { name: 'empty_action', events: [] }
    ]);
});

test('tolerates odd and broken files', () => {
    for (const text of ['', '\u0000\u0001 binary \u0002 junk\n===\n]]]]\n', '[application\nconfig/name=no quotes here\n[[[\n', '[[[[', '=', '"']) {
        const settings = parseProjectGodot(text);
        assert.equal(settings.name, undefined);
        assert.equal(settings.mainScene, undefined);
        assert.deepEqual([settings.features, settings.autoloads, settings.inputActions], [[], [], []]);
    }

    // An unterminated value must not hide what came before it.
    const partial = parseProjectGodot('[application]\nconfig/name="Half"\nrun/main_scene="res://a.tscn\n[input]\njump={ "events": [');
    assert.equal(partial.name, 'Half');
});

test('recognises a Godot 3 project', () => {
    const settings = parseProjectGodot('config_version=4\n\n[application]\n\nconfig/name="Old Game"\nrun/main_scene="res://Main.tscn"\n');
    assert.equal(settings.configVersion, 4);
    assert.equal(settings.godotVersion, undefined);
    const text = formatProjectInfo({ ...settings, projectDir: '/w', scenes: [], scripts: [], filesTruncated: false, otherProjectDirs: [] }, '/w');
    assert.match(text, /Project Godot version: 3\.x \(config_version 4\)/);
    assert.match(text, /Installed Godot: not found/);
});
