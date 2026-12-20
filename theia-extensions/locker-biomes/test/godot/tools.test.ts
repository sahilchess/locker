// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BiomeTool } from '../../src/common/biome-tool.js';
import { createGodotTools, godotTools } from '../../src/node/godot/index.js';
import { copyFixture, docsCacheDir, envWithoutMarker, fixtureDir, needsGodot, plantSecretMarker, recordingGodot, removeTempDirs, tempDir } from './helpers.js';

after(removeTempDirs);

// The class reference cache is redirected so the tests never write to ~/.cache.
const tools = createGodotTools({ docsCacheDir });
const toolOf = (from: BiomeTool[], name: string): BiomeTool => {
    const found = from.find(candidate => candidate.name === name);
    assert.ok(found, `no tool named ${name}`);
    return found;
};
const tool = (name: string): BiomeTool => toolOf(tools, name);

const notWindows = process.platform === 'win32' ? 'uses a shell script as a stand-in for Godot' : false;

test('exports the four tools with valid definitions', () => {
    assert.deepEqual(godotTools.map(entry => entry.name), ['godot_project_info', 'godot_api', 'godot_scene_tree', 'godot_run_game']);
    assert.deepEqual(godotTools.map(entry => entry.readOnly), [true, true, true, false]);
    for (const entry of godotTools) {
        assert.match(entry.name, /^[A-Za-z0-9_]+$/);
        assert.ok(entry.description.length > 80, `${entry.name} needs a description the model can act on`);
        assert.equal(entry.parameters.type, 'object');
        for (const required of entry.parameters.required ?? []) {
            assert.ok(required in entry.parameters.properties, `${entry.name}: ${required}`);
        }
    }
    assert.deepEqual(tool('godot_api').parameters.required, ['query']);
    assert.deepEqual(tool('godot_scene_tree').parameters.required, ['path']);
    assert.match(tool('godot_api').description, /Godot 3 and Godot 4 APIs differ/);
});

test('project info and scene tree work on the fixture', { timeout: 60_000 }, async () => {
    const ctx = { workspaceRoot: fixtureDir };
    const info = await tool('godot_project_info').handler({}, ctx);
    assert.match(info, /Godot project: Locker Fixture Platformer/);
    assert.match(info, /Main scene: res:\/\/scenes\/main\.tscn/);
    assert.match(info, /Input actions \(3\): move_left \[Key A, Key Left\], move_right \[Key D, Key Right\], jump \[Key Space, Key Up\]/);
    assert.match(info, /Installed Godot: /);

    const expected = [
        'Scene res://scenes/player.tscn (5 nodes)',
        'Player (CharacterBody2D)  [script: res://scripts/player.gd]',
        '  Body (Polygon2D)',
        '    Eye (Polygon2D)',
        '  CollisionShape2D (CollisionShape2D)',
        '  Camera2D (Camera2D)'
    ].join('\n');
    for (const path of ['scenes/player.tscn', 'res://scenes/player.tscn', './scenes/player.tscn', `${fixtureDir}/scenes/player.tscn`]) {
        assert.equal(await tool('godot_scene_tree').handler({ path }, ctx), expected, path);
    }
    assert.match(await tool('godot_scene_tree').handler({ path: 'scenes/main.tscn' }, ctx), /call this tool on that scene/);
});

test('scene tree refuses paths it should not read', async () => {
    const ctx = { workspaceRoot: fixtureDir };
    const sceneTree = tool('godot_scene_tree');
    assert.match(await sceneTree.handler({ path: '../../../package.json' }, ctx), /^Error: .* is not a file inside the project folder\. Scenes in this project: res:\/\/scenes\/main\.tscn, res:\/\/scenes\/player\.tscn/);
    const outside = await sceneTree.handler({ path: '/etc/passwd' }, ctx);
    assert.match(outside, /^Error: /);
    assert.doesNotMatch(outside, /root:/);
    assert.match(await sceneTree.handler({ path: '..' }, ctx), /^Error: .*not a file inside the project folder/);
    assert.match(await sceneTree.handler({ path: 'scripts/player.gd' }, ctx), /^Error: res:\/\/scripts\/player\.gd is not a text scene/);
    assert.match(await sceneTree.handler({ path: 'scenes/missing.tscn' }, ctx), /^Error: scene not found: res:\/\/scenes\/missing\.tscn/);
    assert.match(await sceneTree.handler({}, ctx), /^Error: the "path" parameter is required/);
    assert.match(await sceneTree.handler({ path: 42 }, ctx), /^Error: the "path" parameter is required/);
});

test('every tool answers with text in a folder that is not a Godot project', { timeout: 300_000 }, async () => {
    const folder = await tempDir();
    for (const workspaceRoot of [folder, `${folder}/does-not-exist`]) {
        const ctx = { workspaceRoot };
        for (const name of ['godot_project_info', 'godot_scene_tree', 'godot_run_game']) {
            const answer = await tool(name).handler({ path: 'scenes/main.tscn' }, ctx);
            assert.match(answer, /^No Godot project found: there is no project\.godot in /, name);
        }
        // The API lookup does not depend on the project: it answers, or explains what is missing.
        for (const args of [{ query: 'Node2D.position' }, { query: '' }, {}, { query: 7 }]) {
            const answer = await tool('godot_api').handler(args, ctx);
            assert.equal(typeof answer, 'string');
            assert.ok(answer.length > 0);
        }
    }
    // Arguments of the wrong shape must not throw either.
    for (const entry of tools) {
        const answer = await entry.handler(undefined as unknown as Record<string, unknown>, { workspaceRoot: folder });
        assert.equal(typeof answer, 'string', entry.name);
    }
});

test('godot_api answers from the installed Godot', { skip: needsGodot, timeout: 300_000 }, async () => {
    const answer = await tool('godot_api').handler({ query: 'CharacterBody2D.is_on_floor' }, { workspaceRoot: fixtureDir });
    assert.match(answer, /^\[Godot \d+\.\d+(\.\d+)? class reference\]\nCharacterBody2D\.is_on_floor {2}\(method\)\n {2}is_on_floor\(\) -> bool\n/);
});

test('godot_run_game runs the fixture and reports a clean run', { skip: needsGodot, timeout: 300_000 }, async () => {
    const project = await copyFixture();
    const run = tool('godot_run_game');
    const report = await run.handler({ seconds: 2 }, { workspaceRoot: project });
    assert.match(report, /headless for 120 frames/);
    assert.match(report, /No errors or warnings were printed\./);

    assert.match(await run.handler({ scene: 'scenes/nope.tscn' }, { workspaceRoot: project }), /^Error: scene not found: scenes\/nope\.tscn\. Scenes in this project: /);
    const playerOnly = await run.handler({ seconds: '1', scene: 'scenes/player.tscn' }, { workspaceRoot: project });
    assert.match(playerOnly, /^Ran res:\/\/scenes\/player\.tscn with Godot .* headless for 60 frames/);
});

test('godot_run_game starts every Godot process with the environment of the tool call', { skip: notWindows }, async t => {
    t.after(plantSecretMarker());
    const project = await copyFixture();
    const started = async (env?: NodeJS.ProcessEnv): Promise<string[]> => {
        // A new stand-in every time, because the version of an executable is only asked for once.
        const fake = await recordingGodot();
        const report = await toolOf(createGodotTools({ godotPath: fake.command }), 'godot_run_game').handler({ seconds: 1 }, { workspaceRoot: project, env });
        assert.match(report, /^Ran the main scene with Godot 4\.3 headless for 60 frames/);
        return (await fake.calls()).map(call => call.replaceAll(project, 'PROJECT'));
    };
    const runs = ['--version', '--headless --path PROJECT --import', '--path PROJECT --headless --fixed-fps 60 --quit-after 60'];

    // The IDE's own environment has the marker; the one it hands to the call does not.
    assert.deepEqual(await started(envWithoutMarker()), runs.map(run => `|${run}`));
    // Without ctx.env the processes get the environment of this process, as before.
    assert.deepEqual(await started(), runs.map(run => `set|${run}`));
});

test('godot_api exports the class reference with the environment of the tool call', { skip: notWindows }, async t => {
    t.after(plantSecretMarker());
    const started = async (env?: NodeJS.ProcessEnv): Promise<string[]> => {
        const fake = await recordingGodot();
        // An empty cache folder, so that the export really runs.
        const api = toolOf(createGodotTools({ godotPath: fake.command, docsCacheDir: await tempDir() }), 'godot_api');
        assert.match(await api.handler({ query: 'FakeNode.hop' }, { workspaceRoot: fixtureDir, env }), /hop\(\) -> bool/);
        // Without the folder that --doctool writes to: its name is different every time.
        return (await fake.calls()).map(call => call.replace(/ \/.*$/, ''));
    };
    const runs = ['--version', '--headless --doctool', '--headless --dump-extension-api-with-docs --quit'];

    assert.deepEqual(await started(envWithoutMarker()), runs.map(run => `|${run}`));
    assert.deepEqual(await started(), runs.map(run => `set|${run}`));
});

test('Godot is looked for in the environment of the tool call', { skip: notWindows }, async t => {
    t.after(plantSecretMarker());
    // No configured path, so only the environment says where Godot is.
    const info = toolOf(createGodotTools(), 'godot_project_info');
    const env = envWithoutMarker();
    delete env.LOCKER_GODOT_PATH;

    const onPath = await recordingGodot();
    const pathFirst = `${path.dirname(onPath.command)}${path.delimiter}${env.PATH ?? ''}`;
    const fromPath = await info.handler({}, { workspaceRoot: fixtureDir, env: { ...env, PATH: pathFirst } });
    assert.ok(fromPath.includes(`Installed Godot: 4.3 (${onPath.command})`), fromPath);
    assert.deepEqual(await onPath.calls(), ['|--version']);

    const named = await recordingGodot('my-godot');
    const fromVariable = await info.handler({}, { workspaceRoot: fixtureDir, env: { ...env, LOCKER_GODOT_PATH: named.command } });
    assert.ok(fromVariable.includes(`Installed Godot: 4.3 (${named.command})`), fromVariable);
    assert.deepEqual(await named.calls(), ['|--version']);

    // Without ctx.env the variable is read from this process, as before.
    const inherited = await recordingGodot();
    const original = process.env.LOCKER_GODOT_PATH;
    process.env.LOCKER_GODOT_PATH = inherited.command;
    try {
        const fromProcess = await info.handler({}, { workspaceRoot: fixtureDir });
        assert.ok(fromProcess.includes(`Installed Godot: 4.3 (${inherited.command})`), fromProcess);
        assert.deepEqual(await inherited.calls(), ['set|--version']);
    } finally {
        if (original === undefined) {
            delete process.env.LOCKER_GODOT_PATH;
        } else {
            process.env.LOCKER_GODOT_PATH = original;
        }
    }
});
