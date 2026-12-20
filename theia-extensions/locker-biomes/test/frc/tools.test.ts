// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import type { BiomeTool } from '../../src/common/biome-tool.js';
import { clearSourceIndexCache, createFrcTools, frcTools } from '../../src/node/frc/index.js';
import {
    envWithoutMarker, fixturePath, hasUnzip, lines, makeTempDir, MARKER_STATE, plantSecretMarker, PREFERENCES_2027, realInstall, removeTempDirs, vendordepJson,
    writeFiles, writeJar
} from './helpers.js';

after(() => {
    clearSourceIndexCache();
    removeTempDirs();
});

function tool(tools: BiomeTool[], name: string): BiomeTool {
    const found = tools.find(candidate => candidate.name === name);
    assert.ok(found, `tool ${name} is missing`);
    return found;
}

/** Tools that only see the given install roots (none by default), so results do not depend on the machine. */
function isolatedTools(roots: string[] = [makeTempDir()]): BiomeTool[] {
    return createFrcTools({ install: { roots } });
}

function fakeInstall(year: string): { root: string; install: string } {
    const root = makeTempDir();
    const install = path.join(root, year);
    fs.mkdirSync(path.join(install, 'jdk', 'bin'), { recursive: true });
    fs.mkdirSync(path.join(install, 'maven'), { recursive: true });
    return { root, install };
}

test('exposes the three FRC tools with model-safe names and schemas', () => {
    assert.deepEqual(frcTools.map(candidate => [candidate.name, candidate.readOnly]), [['frc_project_info', true], ['frc_wpilib_api', true], ['frc_gradle_build', false]]);
    for (const candidate of frcTools) {
        assert.match(candidate.name, /^[A-Za-z0-9_]+$/);
        assert.ok(candidate.description.length > 80, `${candidate.name} needs a description that says when to use it`);
        assert.equal(candidate.parameters.type, 'object');
        assert.equal(typeof candidate.handler, 'function');
    }
    const api = tool(frcTools, 'frc_wpilib_api');
    assert.deepEqual(api.parameters.required, ['query']);
    assert.equal(api.parameters.properties.query.type, 'string');
    assert.match(api.description, /older season/);
    assert.deepEqual(tool(frcTools, 'frc_gradle_build').parameters.properties, {});
});

test('every tool answers with text in a folder that is not an FRC project', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, { 'package.json': '{}', 'src/index.ts': 'export {};' });
    const tools = isolatedTools();
    const info = await tool(tools, 'frc_project_info').handler({}, { workspaceRoot: workspace });
    assert.match(info, /^No FRC robot project found in /);
    assert.match(info, /No WPILib installation was found on this machine either/);
    // Without a project there is nothing to build, and nothing may be run.
    const build = await tool(tools, 'frc_gradle_build').handler({}, { workspaceRoot: workspace });
    assert.match(build, /^No FRC robot project found in /);
    const api = await tool(tools, 'frc_wpilib_api').handler({ query: 'PIDController' }, { workspaceRoot: workspace });
    assert.match(api, /^No WPILib installation found \(looked in /);
    // The default tools (real machine state) must not throw either.
    for (const candidate of frcTools) {
        assert.equal(typeof await candidate.handler({ query: 'PIDController' }, { workspaceRoot: workspace }), 'string');
    }
});

test('bad arguments and missing folders give messages, not exceptions', async () => {
    const tools = isolatedTools();
    const api = tool(tools, 'frc_wpilib_api');
    const ctx = { workspaceRoot: path.join(makeTempDir(), 'does', 'not', 'exist') };
    assert.match(await api.handler({}, ctx), /^Error: frc_wpilib_api needs a "query"/);
    assert.match(await api.handler({ query: 42 }, ctx), /^Error: frc_wpilib_api needs a "query"/);
    assert.match(await api.handler({ query: '   ' }, ctx), /^Error: frc_wpilib_api needs a "query"/);
    assert.match(await api.handler(undefined as unknown as Record<string, unknown>, ctx), /^Error: frc_wpilib_api needs a "query"/);
    assert.match(await tool(tools, 'frc_project_info').handler({}, ctx), /^No FRC robot project found/);
    assert.match(await tool(tools, 'frc_gradle_build').handler({}, ctx), /^No FRC robot project found/);
});

test('frc_project_info describes the fixture', async () => {
    const { root, install } = fakeInstall('2027_alpha7');
    const text = await tool(isolatedTools([root]), 'frc_project_info').handler({}, { workspaceRoot: fixturePath() });
    assert.equal(text, [
        `FRC robot project: ${fixturePath()}`,
        'WPILib year: 2027_alpha7',
        'Language: java',
        'Team number: 9999',
        'GradleRIO version: 2027.0.0-alpha-7',
        `Robot class: ${path.join('src', 'main', 'java', 'first', 'robot', 'Robot.java')} extends TimedRobot (org.wpilib.framework.TimedRobot)`,
        'Command framework: Commands v2',
        'Vendordeps (1):',
        '- Commands V2 1.0.0 (CommandsV2.json, for WPILib 2027_alpha7)',
        `WPILib install: ${install} (matches the project year)`,
        `JDK for builds: ${path.join(install, 'jdk')}`
    ].join('\n'));
});

test('frc_project_info lists warnings and a fallback install', async () => {
    const { root, install } = fakeInstall('2026');
    const text = await tool(isolatedTools([root]), 'frc_project_info').handler({}, { workspaceRoot: fixturePath() });
    assert.match(text, new RegExp(`WPILib install: ${install.replace(/[\\.]/g, '\\$&')} \\(fallback: WPILib 2027_alpha7 is not installed, so APIs may differ\\)`));
    assert.match(text, /Warnings:\n- WPILib 2027_alpha7 is not installed\. Using the 2026 install instead, so APIs may differ\.$/);
    const none = await tool(isolatedTools(), 'frc_project_info').handler({}, { workspaceRoot: fixturePath() });
    assert.match(none, /WPILib install: none found\nWarnings:\n- No WPILib installation was found on this machine\.$/);
});

test('frc_wpilib_api searches the install that matches the project and warns about a conflicting library', async t => {
    if (!hasUnzip()) {
        t.skip('unzip is not installed');
        return;
    }
    const { root, install } = fakeInstall('2027_alpha7');
    writeJar(path.join(install, 'maven', 'org', 'wpilib', 'commandsv2', 'commandsv2-java', '1.0', 'commandsv2-java-1.0-sources.jar'), {
        'org/wpilib/command2/Command.java': lines(
            'package org.wpilib.command2;',
            '',
            '/** A v2 command. */',
            'public abstract class Command {',
            '  /** Runs once at the start. */',
            '  public void initialize() {}',
            '}'
        )
    });
    writeJar(path.join(install, 'maven', 'org', 'wpilib', 'commandsv3-java', '1.0', 'commandsv3-java-1.0-sources.jar'), {
        'org/wpilib/command3/Command.java': lines(
            'package org.wpilib.command3;', '', '/** A v3 command. */', 'public interface Command {', '  /** The name. */', '  String name();', '}')
    });
    // As in the real 2027 files, the uuid in conflictsWith does not match, so the file name has to.
    writeFiles(install, {
        'vendordeps/CommandsV3.json': vendordepJson({
            fileName: 'CommandsV3.json', name: 'Commands v3', uuid: 'v3-uuid',
            javaDependencies: [{ groupId: 'org.wpilib', artifactId: 'commandsv3-java', version: 'wpilib' }]
        })
    });
    const tools = isolatedTools([root]);
    const text = await tool(tools, 'frc_wpilib_api').handler({ query: 'Command' }, { workspaceRoot: fixturePath() });
    assert.match(text, new RegExp(`^WPILib 2027_alpha7 API, read from the sources in ${install.replace(/[\\.]/g, '\\$&')}\n\n## org\\.wpilib\\.command2\\.Command\n`));
    assert.ok(text.includes([
        '## org.wpilib.command3.Command',
        'interface from commandsv3-java-1.0-sources.jar',
        'A v3 command.',
        'public interface Command',
        'Note: This is part of "Commands v3", which conflicts with the "Commands V2" vendordep this project uses. Do not use it in this project.'
    ].join('\n')), text);
    assert.ok(text.indexOf('command2.Command') < text.indexOf('command3.Command'));

    // A project of another year still gets an answer, with a note that the install is a different year.
    const older = makeTempDir();
    writeFiles(older, {
        '.wpilib/wpilib_preferences.json': PREFERENCES_2027.replace('2027_alpha7', '2026'),
        'build.gradle': 'plugins { id "edu.wpi.first.GradleRIO" version "2026.1.1" }'
    });
    const fallback = await tool(tools, 'frc_wpilib_api').handler({ query: 'Command.initialize' }, { workspaceRoot: older });
    assert.match(fallback, /Note: the project targets WPILib 2026, which is not installed\. These results are from 2027_alpha7/);
    assert.match(fallback, /- public void initialize\(\)\n {4}Runs once at the start\./);

    // Outside a robot project the newest install is used.
    const plain = await tool(tools, 'frc_wpilib_api').handler({ query: 'Command.name' }, { workspaceRoot: makeTempDir() });
    assert.match(plain, /Note: this folder is not an FRC robot project, so the newest installed WPILib was used\./);
    assert.match(plain, /- String name\(\)/);
});

test('frc_wpilib_api reports an install without sources', async () => {
    const { root } = fakeInstall('2027_alpha7');
    const text = await tool(isolatedTools([root]), 'frc_wpilib_api').handler({ query: 'PIDController' }, { workspaceRoot: fixturePath() });
    assert.match(text, /No Java sources jars were found under /);
});

test('frc_gradle_build builds the detected project with the install JDK', async t => {
    if (process.platform === 'win32') {
        t.skip('needs a POSIX shell');
        return;
    }
    const { root, install } = fakeInstall('2027_alpha7');
    const workspace = makeTempDir();
    writeFiles(workspace, {
        'robot/.wpilib/wpilib_preferences.json': PREFERENCES_2027,
        'robot/build.gradle': 'plugins { id "org.wpilib.GradleRIO" version "2027.0.0-alpha-7" }',
        'robot/gradlew': '#!/bin/sh\necho "$JAVA_HOME|$PWD|$@" > ran.txt\necho "BUILD SUCCESSFUL in 1s"\n'
    });
    const tools = createFrcTools({ install: { roots: [root] }, gradleArgs: ['--offline'] });
    const text = await tool(tools, 'frc_gradle_build').handler({}, { workspaceRoot: workspace });
    assert.match(text, /^BUILD SUCCESSFUL in [\d.]+s$/);
    const [javaHome, cwd, args] = fs.readFileSync(path.join(workspace, 'robot', 'ran.txt'), 'utf8').trim().split('|');
    assert.equal(javaHome, path.join(install, 'jdk'));
    assert.equal(fs.realpathSync(cwd), fs.realpathSync(path.join(workspace, 'robot')));
    assert.equal(args, 'build --console=plain --offline');

    // With no WPILib install the build still runs, and the result says which Java was used.
    const noJdk = await tool(isolatedTools(), 'frc_gradle_build').handler({}, { workspaceRoot: workspace });
    assert.match(noJdk, /^BUILD SUCCESSFUL in [\d.]+s\nNote: no WPILib JDK was found, so the build used whatever Java is on this machine\.$/);
});

test('frc_gradle_build runs Gradle with the environment of the tool call', async t => {
    if (process.platform === 'win32') {
        t.skip('needs a POSIX shell');
        return;
    }
    t.after(plantSecretMarker());
    const { root, install } = fakeInstall('2027_alpha7');
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': PREFERENCES_2027,
        'build.gradle': 'plugins { id "org.wpilib.GradleRIO" version "2027.0.0-alpha-7" }',
        // The build script reports what it can see, as a script that prints its environment would.
        gradlew: `#!/bin/sh\necho "${MARKER_STATE}|$ONLY_IN_CALL|$JAVA_HOME|\${PATH%%:*}" > env.txt\necho "BUILD SUCCESSFUL in 1s"\n`
    });
    const seen = (): string[] => fs.readFileSync(path.join(workspace, 'env.txt'), 'utf8').trim().split('|');
    const build = tool(createFrcTools({ install: { roots: [root] } }), 'frc_gradle_build');
    const jdk = path.join(install, 'jdk');

    // The IDE's own environment has the marker; the one it hands to the call does not.
    const withEnv = await build.handler({}, { workspaceRoot: workspace, env: { ...envWithoutMarker(), ONLY_IN_CALL: 'yes' } });
    assert.match(withEnv, /^BUILD SUCCESSFUL in [\d.]+s$/);
    assert.deepEqual(seen(), ['', 'yes', jdk, path.join(jdk, 'bin')]);

    // Without ctx.env the build gets the environment of this process, as before.
    const withoutEnv = await build.handler({}, { workspaceRoot: workspace });
    assert.match(withoutEnv, /^BUILD SUCCESSFUL in [\d.]+s$/);
    assert.deepEqual(seen(), ['set', '', jdk, path.join(jdk, 'bin')]);
});

test('frc_wpilib_api runs unzip with the environment of the tool call', async t => {
    const realUnzip = process.platform === 'win32' ? '' : spawnSync('sh', ['-c', 'command -v unzip'], { encoding: 'utf8' }).stdout.trim();
    if (!realUnzip) {
        t.skip('needs a POSIX shell and unzip');
        return;
    }
    const { root, install } = fakeInstall('2027_alpha7');
    writeJar(path.join(install, 'maven', 'org', 'wpilib', 'demo', 'demo-java', '1.0', 'demo-java-1.0-sources.jar'), {
        'org/wpilib/demo/Arm.java': lines('package org.wpilib.demo;', '', 'public class Arm {', '  /** Moves the arm. */', '  public void moveTo(double angle) {}', '}')
    });
    // A stand-in `unzip` that notes whether it can see the marker and then lets the real one do the work.
    const bin = makeTempDir();
    const log = path.join(bin, 'calls.log');
    writeFiles(bin, { unzip: `#!/bin/sh\necho "seen:${MARKER_STATE}" >> "${log}"\nexec "${realUnzip}" "$@"\n` });
    fs.chmodSync(path.join(bin, 'unzip'), 0o755);
    const originalPath = process.env.PATH;
    const removeMarker = plantSecretMarker();
    t.after(() => {
        process.env.PATH = originalPath;
        removeMarker();
    });
    process.env.PATH = `${bin}${path.delimiter}${originalPath ?? ''}`;
    /** What each `unzip` run since the last call saw. */
    const calls = (): string[] => {
        const seen = fs.readFileSync(log, 'utf8').trim().split('\n');
        fs.rmSync(log);
        return seen;
    };
    const api = tool(isolatedTools([root]), 'frc_wpilib_api');

    // One run lists the jar and another reads the class: neither may see the marker.
    clearSourceIndexCache();
    assert.match(await api.handler({ query: 'Arm.moveTo' }, { workspaceRoot: fixturePath(), env: envWithoutMarker() }), /- public void moveTo\(double angle\)/);
    const withEnv = calls();
    assert.ok(withEnv.length >= 2, `unzip ran ${withEnv.length} times`);
    assert.deepEqual([...new Set(withEnv)], ['seen:']);

    // Without ctx.env they get the environment of this process, as before.
    clearSourceIndexCache();
    assert.match(await api.handler({ query: 'Arm.moveTo' }, { workspaceRoot: fixturePath() }), /- public void moveTo\(double angle\)/);
    const withoutEnv = calls();
    assert.ok(withoutEnv.length >= 2, `unzip ran ${withoutEnv.length} times`);
    assert.deepEqual([...new Set(withoutEnv)], ['seen:set']);
});

test('WPILib installs are looked for in the environment of the tool call', async t => {
    if (process.platform !== 'linux') {
        t.skip('XDG_DATA_HOME is only read on Linux');
        return;
    }
    // A year no machine has, so only the install below can match it.
    const dataHome = makeTempDir();
    const install = path.join(dataHome, 'wpilib', '2099');
    fs.mkdirSync(path.join(install, 'jdk', 'bin'), { recursive: true });
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': PREFERENCES_2027.replace('2027_alpha7', '2099'),
        'build.gradle': 'plugins { id "org.wpilib.GradleRIO" version "2099.1.1" }'
    });
    const info = tool(frcTools, 'frc_project_info');
    const withEnv = await info.handler({}, { workspaceRoot: workspace, env: { ...process.env, XDG_DATA_HOME: dataHome } });
    assert.ok(withEnv.includes(`WPILib install: ${install} (matches the project year)`), withEnv);
    // Without ctx.env this process's environment is read, which does not point at that folder.
    assert.ok(!(await info.handler({}, { workspaceRoot: workspace })).includes(install));
    // Folders named in the tool options still win over the environment.
    const fixed = tool(isolatedTools(), 'frc_project_info');
    assert.match(await fixed.handler({}, { workspaceRoot: workspace, env: { ...process.env, XDG_DATA_HOME: dataHome } }), /WPILib install: none found/);
});

test('real install: frc_wpilib_api finds PIDController.calculate for the fixture', async t => {
    if (!hasUnzip() || !await realInstall()) {
        t.skip('WPILib 2027_alpha7 (or unzip) is not installed');
        return;
    }
    const text = await tool(frcTools, 'frc_wpilib_api').handler({ query: 'PIDController.calculate' }, { workspaceRoot: fixturePath() });
    t.diagnostic(text);
    assert.match(text, /^WPILib 2027_alpha7 API, read from the sources in /);
    assert.match(text, /\n## org\.wpilib\.[\w.]+\.PIDController\nclass from wpimath-java-[\w.-]+-sources\.jar\n/);
    assert.match(text, /\n- public double calculate\(double measurement, double setpoint\)\n {4}\S/);
    assert.ok(text.length <= 6000);

    const info = await tool(frcTools, 'frc_project_info').handler({}, { workspaceRoot: fixturePath() });
    t.diagnostic(info);
    assert.match(info, /WPILib install: .*2027_alpha7 \(matches the project year\)/);
});
