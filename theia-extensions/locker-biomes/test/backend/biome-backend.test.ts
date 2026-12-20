// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BiomeTool, BiomeToolContext } from '../../src/common/biome-tool.js';
import { BiomeBackend, MAX_TOOL_RESULT_CHARS, quoteArgument } from '../../src/node/biome-backend.js';
import { BIOMES_DIR_VARIABLE, biomeDirCandidates, findBiomesDir } from '../../src/node/biome-paths.js';
import { fixtureDir, makeTempDir, removeTempDirs, shippedBiomesDir, writeFiles } from '../biome/helpers.js';

after(removeTempDirs);

const posix = process.platform !== 'win32';

function fakeTool(name: string, handler: (args: Record<string, unknown>, ctx: BiomeToolContext) => Promise<string>, readOnly = true): BiomeTool {
    return { name, description: `${name} for tests`, parameters: { type: 'object', properties: {} }, readOnly, handler };
}

/** A biomes folder with one biome whose manifest is given. */
function biomesDirWith(id: string, manifest: Record<string, unknown>): string {
    const dir = makeTempDir();
    writeFiles(dir, {
        'general/manifest.json': JSON.stringify({ id: 'general', name: 'General', color: '#7c5cff' }),
        'general/agent.md': 'General text.',
        [`${id}/manifest.json`]: JSON.stringify({ id, name: id.toUpperCase(), color: '#2f81f7', ...manifest }),
        [`${id}/agent.md`]: `Text of ${id}.`
    });
    return dir;
}

test('the shipped biomes load with their tools and nothing to complain about', async () => {
    const catalog = await new BiomeBackend({ biomesDir: shippedBiomesDir() }).getCatalog();
    assert.deepEqual(catalog.problems, []);
    assert.deepEqual(catalog.biomes.map(biome => biome.manifest.id), ['general', 'frc', 'godot']);
    assert.deepEqual(catalog.tools.map(tool => tool.name).sort(), [
        'frc_gradle_build', 'frc_project_info', 'frc_wpilib_api', 'godot_api', 'godot_project_info', 'godot_run_game', 'godot_scene_tree'
    ]);
    // Only tools that start a build or a game ask the user first.
    assert.deepEqual(catalog.tools.filter(tool => !tool.readOnly).map(tool => tool.name).sort(), ['frc_gradle_build', 'godot_run_game']);
    for (const biome of catalog.biomes) {
        assert.ok(biome.prompt.trim().length > 0, `${biome.manifest.id} has prompt text`);
        assert.equal((biome as unknown as Record<string, unknown>).dir, undefined, 'folder paths stay in the backend');
    }
});

test('a tool a manifest names that does not exist is reported and left out', async () => {
    const dir = biomesDirWith('demo', { agent: { tools: ['demo_info', 'demo_missing'] } });
    const backend = new BiomeBackend({ biomesDir: dir, tools: [fakeTool('demo_info', async () => 'ok'), fakeTool('unused_tool', async () => 'ok')] });
    const catalog = await backend.getCatalog();
    assert.deepEqual(catalog.biomes.find(biome => biome.manifest.id === 'demo')?.manifest.agent.tools, ['demo_info']);
    assert.deepEqual(catalog.tools.map(tool => tool.name), ['demo_info']);
    assert.equal(catalog.problems.length, 1);
    assert.match(catalog.problems[0], /^demo\/manifest\.json: "demo_missing" is not a tool Locker has/);
});

test('a missing biomes folder gives a message instead of an error', async () => {
    const empty = makeTempDir();
    const catalog = await new BiomeBackend({ paths: { env: {}, appPath: path.join(empty, 'a', 'b') } }).getCatalog();
    assert.deepEqual(catalog.biomes, []);
    assert.match(catalog.problems[0], /built-in biomes were not found/);
});

test('the biomes folder is the one the start script names, then the installed one, then the repository one', { skip: !posix }, async () => {
    const candidates = biomeDirCandidates({ env: { [BIOMES_DIR_VARIABLE]: '/opt/named' }, appPath: '/opt/Locker/resources/app.asar', resourcesPath: '/opt/Locker/resources' });
    assert.deepEqual(candidates, ['/opt/named', '/opt/Locker/resources/app/biomes', '/opt/Locker/biomes']);
    assert.deepEqual(biomeDirCandidates({ env: { [BIOMES_DIR_VARIABLE]: 'relative/path' }, appPath: '/repo/applications/electron' }).at(-1), '/repo/biomes');
    assert.ok(!biomeDirCandidates({ env: { [BIOMES_DIR_VARIABLE]: 'relative/path' }, appPath: '/repo/applications/electron' }).includes('relative/path'));
    const repo = path.dirname(shippedBiomesDir());
    assert.equal(await findBiomesDir({ env: {}, appPath: path.join(repo, 'applications', 'electron'), resourcesPath: '' }), shippedBiomesDir());
});

test('a folder is recognised by what is in it', async () => {
    const backend = new BiomeBackend({ biomesDir: shippedBiomesDir() });
    assert.equal((await backend.inspectWorkspace(fixtureDir('robot-2027'))).matches[0]?.id, 'frc');
    assert.equal((await backend.inspectWorkspace(fixtureDir('godot-4.7'))).matches[0]?.id, 'godot');
    const plain = makeTempDir();
    writeFiles(plain, { 'README.md': '# hi', 'src/main.py': 'print(1)' });
    assert.deepEqual(await backend.inspectWorkspace(plain), { matches: [], override: undefined, problems: [] });
    assert.deepEqual(await backend.inspectWorkspace('not/absolute'), { matches: [], problems: [] });
    assert.deepEqual((await backend.inspectWorkspace(path.join(plain, 'does-not-exist'))).matches, []);
});

test('a project can name its biome and add notes, and a biome that does not exist is ignored with a message', async () => {
    const backend = new BiomeBackend({ biomesDir: shippedBiomesDir() });
    const project = makeTempDir();
    writeFiles(project, { '.locker/locker-biome.json': JSON.stringify({ biome: 'godot', promptAppend: 'Our game is called Hop.' }) });
    const found = await backend.inspectWorkspace(project);
    assert.deepEqual(found.override, { biome: 'godot', promptAppend: 'Our game is called Hop.' });
    assert.deepEqual(found.problems, []);

    const other = makeTempDir();
    writeFiles(other, { '.locker/locker-biome.json': JSON.stringify({ biome: 'unreal', promptAppend: 'Keep this.' }) });
    const ignored = await backend.inspectWorkspace(other);
    assert.equal(ignored.override?.biome, undefined);
    assert.equal(ignored.override?.promptAppend, 'Keep this.');
    assert.match(ignored.problems[0], /there is no biome called "unreal"/);
});

test('a tool runs in the open folder with an environment that has no provider keys, unless the user chose otherwise', async () => {
    const seen: BiomeToolContext[] = [];
    const tool = fakeTool('demo_info', async (args, ctx) => {
        seen.push(ctx);
        return `hello ${String(args.who ?? 'nobody')}`;
    });
    const env = { PATH: '/usr/bin', FAKE_PROVIDER_KEY: 'made-up' };
    const backend = new BiomeBackend({
        biomesDir: shippedBiomesDir(), tools: [tool], env,
        scrubEnvironment: full => Object.fromEntries(Object.entries(full).filter(([name]) => name !== 'FAKE_PROVIDER_KEY'))
    });
    const root = makeTempDir();
    assert.equal(await backend.callTool('demo_info', { who: 'you' }, { workspaceRoot: root }), 'hello you');
    assert.equal(seen[0].workspaceRoot, root);
    assert.deepEqual(seen[0].env, { PATH: '/usr/bin' });
    await backend.callTool('demo_info', {}, { workspaceRoot: root, keepProviderKeys: true });
    assert.deepEqual(seen[1].env, env);
});

test('a tool call that cannot run, fails or says too much still gives the model plain text', async () => {
    const controller = new AbortController();
    const tools = [
        fakeTool('demo_throws', async () => { throw new Error('disk on fire'); }),
        fakeTool('demo_long', async () => 'x'.repeat(MAX_TOOL_RESULT_CHARS + 500)),
        fakeTool('demo_signal', async (_args, ctx) => `aborted: ${ctx.signal?.aborted}`),
        fakeTool('demo_args', async args => JSON.stringify(args)),
        fakeTool('demo_nothing', async () => undefined as unknown as string)
    ];
    const backend = new BiomeBackend({ biomesDir: shippedBiomesDir(), tools });
    const options = { workspaceRoot: makeTempDir() };
    assert.equal(await backend.callTool('nope', {}, options), 'Error: there is no biome tool called "nope".');
    assert.match(await backend.callTool('demo_args', {}, { workspaceRoot: '' }), /^Error: no project folder is open/);
    assert.match(await backend.callTool('demo_args', {}, { workspaceRoot: 'relative' }), /^Error: no project folder is open/);
    assert.equal(await backend.callTool('demo_throws', {}, options), 'Error: disk on fire');
    const long = await backend.callTool('demo_long', {}, options);
    assert.ok(long.length < MAX_TOOL_RESULT_CHARS + 100);
    assert.match(long, /\(cut: the result was \d+ characters long\)$/);
    controller.abort();
    assert.equal(await backend.callTool('demo_signal', {}, options, controller.signal), 'aborted: true');
    assert.equal(await backend.callTool('demo_args', undefined, options), '{}');
    assert.equal(await backend.callTool('demo_args', ['not', 'an', 'object'] as unknown as Record<string, unknown>, options), '{}');
    assert.equal(await backend.callTool('demo_nothing', {}, options), 'Error: the tool returned nothing.');
});

test('the FRC build button runs in the robot project with the JDK of the matching WPILib', async () => {
    const wpilib = makeTempDir();
    fs.mkdirSync(path.join(wpilib, '2027_alpha7', 'jdk', 'bin'), { recursive: true });
    const env = { PATH: '/usr/bin' };
    const backend = new BiomeBackend({ biomesDir: shippedBiomesDir(), wpilib: { roots: [wpilib] }, env, platform: 'linux' });
    const plan = await backend.planAction('frc', 'build', { workspaceRoot: fixtureDir('robot-2027') });
    const jdk = path.join(wpilib, '2027_alpha7', 'jdk');
    assert.deepEqual(plan, {
        ok: true,
        cwd: fixtureDir('robot-2027'),
        command: `JAVA_HOME=${quoteArgument(jdk, 'linux')} ./gradlew build`,
        env: { JAVA_HOME: jdk, PATH: `${path.join(jdk, 'bin')}${path.delimiter}/usr/bin` },
        note: 'Using the JDK of WPILib 2027_alpha7.'
    });

    const none = new BiomeBackend({ biomesDir: shippedBiomesDir(), wpilib: { roots: [makeTempDir()] }, env, platform: 'linux' });
    const withoutJdk = await none.planAction('frc', 'build', { workspaceRoot: fixtureDir('robot-2027') });
    assert.ok(withoutJdk.ok);
    assert.equal(withoutJdk.command, './gradlew build');
    assert.equal(withoutJdk.env, undefined);
    assert.match(withoutJdk.note ?? '', /No WPILib JDK was found/);

    const windows = new BiomeBackend({ biomesDir: shippedBiomesDir(), wpilib: { roots: [makeTempDir()] }, env, platform: 'win32' });
    const onWindows = await windows.planAction('frc', 'build', { workspaceRoot: fixtureDir('robot-2027') });
    assert.ok(onWindows.ok && onWindows.command === 'gradlew.bat build');
});

test('a button that cannot run says why', async () => {
    const backend = new BiomeBackend({ biomesDir: shippedBiomesDir(), wpilib: { roots: [makeTempDir()] }, env: { PATH: '' }, platform: 'linux' });
    const plain = makeTempDir();
    const noRobot = await backend.planAction('frc', 'build', { workspaceRoot: plain });
    assert.ok(!noRobot.ok && /No FRC robot project was found/.test(noRobot.message));
    const noGame = await backend.planAction('godot', 'run', { workspaceRoot: plain });
    assert.ok(!noGame.ok && /No Godot project was found/.test(noGame.message));
    const gone = await backend.planAction('frc', 'launch-rocket', { workspaceRoot: plain });
    assert.ok(!gone.ok && /not part of the biome any more/.test(gone.message));
    const noFolder = await backend.planAction('frc', 'build', { workspaceRoot: '' });
    assert.ok(!noFolder.ok && /Open your project folder first/.test(noFolder.message));
});

test('the Godot buttons use the Godot from the settings and quote paths with spaces', { skip: !posix }, async () => {
    const tools = makeTempDir();
    const godot = path.join(tools, 'Godot 4', 'godot');
    writeFiles(tools, { 'Godot 4/godot': '#!/bin/sh\nexit 0\n' });
    fs.chmodSync(godot, 0o755);
    const workspace = makeTempDir();
    const game = path.join(workspace, 'my game');
    writeFiles(workspace, { 'my game/project.godot': 'config_version=5\n\n[application]\nconfig/name="Hop"\n' });
    const backend = new BiomeBackend({ biomesDir: shippedBiomesDir(), env: { PATH: '' }, platform: 'linux' });
    const run = await backend.planAction('godot', 'run', { workspaceRoot: workspace, godotPath: godot });
    assert.deepEqual(run, { ok: true, cwd: game, command: `'${godot}' --path '${game}'` });
    const editor = await backend.planAction('godot', 'editor', { workspaceRoot: workspace, godotPath: godot });
    assert.ok(editor.ok && editor.command === `'${godot}' --editor --path '${game}'`);

    const missing = await backend.planAction('godot', 'run', { workspaceRoot: workspace, godotPath: path.join(tools, 'nope') });
    // Without the configured binary the search goes on to the usual places, which may or may not have a Godot.
    assert.ok(missing.ok || /Godot was not found on this computer/.test(missing.message));
});

test('one path starts Godot: the program itself, or a launcher script when Godot is a Flatpak', { skip: process.platform !== 'linux' }, async () => {
    const tools = makeTempDir();
    writeFiles(tools, { 'Godot 4/godot': '#!/bin/sh\nexit 0\n', 'bin/flatpak': '#!/bin/sh\nexit 0\n' });
    const godot = path.join(tools, 'Godot 4', 'godot');
    const flatpak = path.join(tools, 'bin', 'flatpak');
    fs.chmodSync(godot, 0o755);
    fs.chmodSync(flatpak, 0o755);
    const launcherDir = path.join(makeTempDir(), 'bin');
    const workspaceRoot = makeTempDir();

    const plain = new BiomeBackend({ biomesDir: shippedBiomesDir(), env: { PATH: '' }, launcherDir });
    assert.equal(await plain.godotProgram({ workspaceRoot, godotPath: godot }), godot);
    assert.equal(fs.existsSync(launcherDir), false, 'a plain program needs no launcher');

    // This stand-in for `flatpak` says yes to every question, so the Flatpak counts as installed.
    const sandboxed = new BiomeBackend({ biomesDir: shippedBiomesDir(), env: { PATH: path.dirname(flatpak) }, launcherDir });
    const launcher = await sandboxed.godotProgram({ workspaceRoot });
    assert.equal(launcher, path.join(launcherDir, 'godot'));
    const script = fs.readFileSync(launcher!, 'utf8');
    assert.match(script, /^#!\/bin\/sh\n/);
    assert.ok(script.endsWith(`exec ${flatpak} run --die-with-parent org.godotengine.Godot "$@"\n`), script);
    assert.equal(fs.statSync(launcher!).mode & 0o111, 0o111, 'the launcher can be run');
    assert.equal(await sandboxed.godotProgram({ workspaceRoot }), launcher, 'asking again gives the same launcher');

    const nowhere = new BiomeBackend({ biomesDir: shippedBiomesDir(), env: { PATH: path.dirname(flatpak) } });
    assert.equal(await nowhere.godotProgram({ workspaceRoot }), undefined, 'without a folder for it, no launcher is written');
});

test('arguments are quoted only when they need it', () => {
    assert.equal(quoteArgument('--path', 'linux'), '--path');
    assert.equal(quoteArgument('/home/me/game', 'linux'), '/home/me/game');
    assert.equal(quoteArgument('/home/me/my game', 'linux'), "'/home/me/my game'");
    assert.equal(quoteArgument("it's", 'linux'), "'it'\\''s'");
    assert.equal(quoteArgument('$(rm -rf ~)', 'linux'), "'$(rm -rf ~)'");
    assert.equal(quoteArgument('', 'linux'), "''");
    assert.equal(quoteArgument('C:\\My Games\\hop', 'win32'), '"C:\\My Games\\hop"');
});
