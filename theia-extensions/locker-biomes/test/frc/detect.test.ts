// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { detectCommandsVersion, detectFrcProject, findRobotProject, readVendordepFolder } from '../../src/node/frc/index.js';
import { fixturePath, lines, makeTempDir, PREFERENCES_2027, removeTempDirs, vendordepJson, writeFiles } from './helpers.js';

after(removeTempDirs);

/** A root with no WPILib installs, so results do not depend on the machine. */
function noInstalls(): { roots: string[] } {
    return { roots: [makeTempDir()] };
}

function fakeInstallRoot(year: string): string {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, year, 'jdk', 'bin'), { recursive: true });
    return root;
}

const GRADLE_2027 = 'plugins {\n    id "java"\n    id "org.wpilib.GradleRIO" version "2027.0.0-alpha-7"\n}\n';

test('reads the robot-2027 fixture', async () => {
    const info = await detectFrcProject(fixturePath(), noInstalls());
    assert.ok(info);
    assert.equal(info.projectRoot, fixturePath());
    assert.equal(info.projectYear, '2027_alpha7');
    assert.equal(info.language, 'java');
    assert.equal(info.teamNumber, 9999);
    assert.equal(info.gradleRioVersion, '2027.0.0-alpha-7');
    assert.equal(info.commandsVersion, 'v2');
    assert.equal(info.robotBaseClass, 'TimedRobot');
    assert.equal(info.robotBaseClassQualified, 'org.wpilib.framework.TimedRobot');
    assert.equal(info.robotClassFile, path.join('src', 'main', 'java', 'first', 'robot', 'Robot.java'));
    assert.equal(info.vendordeps.length, 1);
    const [commands] = info.vendordeps;
    assert.equal(commands.fileName, 'CommandsV2.json');
    assert.equal(commands.name, 'Commands V2');
    assert.equal(commands.version, '1.0.0');
    assert.equal(commands.year, '2027_alpha7');
    assert.deepEqual(commands.javaArtifacts, ['org.wpilib.commandsv2:commandsv2-java']);
    assert.equal(commands.conflictsWith[0].fileName, 'CommandsV3.json');
    // No installs in the given roots: reported, not thrown.
    assert.equal(info.wpilibInstall, undefined);
    assert.deepEqual(info.warnings, ['No WPILib installation was found on this machine.']);
});

test('matches the fixture to the install of its year', async () => {
    const root = fakeInstallRoot('2027_alpha7');
    const info = await detectFrcProject(fixturePath(), { roots: [root] });
    assert.equal(info?.wpilibInstall?.install.path, path.join(root, '2027_alpha7'));
    assert.equal(info?.wpilibInstall?.install.jdkPath, path.join(root, '2027_alpha7', 'jdk'));
    assert.equal(info?.wpilibInstall?.isFallback, false);
    assert.deepEqual(info?.warnings, []);
});

test('flags a fallback install when the project year is not installed', async () => {
    const info = await detectFrcProject(fixturePath(), { roots: [fakeInstallRoot('2026')] });
    assert.equal(info?.wpilibInstall?.install.year, '2026');
    assert.equal(info?.wpilibInstall?.isFallback, true);
    assert.match(info?.warnings.join('\n') ?? '', /WPILib 2027_alpha7 is not installed/);
});

test('finds a robot project one level below the workspace root', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, {
        'README.md': 'team repo',
        'docs/notes.txt': 'nothing here',
        'robot/.wpilib/wpilib_preferences.json': PREFERENCES_2027,
        'robot/build.gradle': GRADLE_2027
    });
    assert.equal(await findRobotProject(workspace), path.join(workspace, 'robot'));
    const info = await detectFrcProject(workspace, noInstalls());
    assert.equal(info?.projectRoot, path.join(workspace, 'robot'));
    assert.equal(info?.gradleRioVersion, '2027.0.0-alpha-7');
});

test('does not look deeper than one level', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, { 'a/b/.wpilib/wpilib_preferences.json': PREFERENCES_2027 });
    assert.equal(await findRobotProject(workspace), undefined);
});

test('a folder that is not an FRC project gives undefined', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, { 'package.json': '{}', 'src/index.ts': 'export {};', 'build.gradle': 'plugins { id "java" }' });
    assert.equal(await detectFrcProject(workspace, noInstalls()), undefined);
    assert.equal(await detectFrcProject(path.join(workspace, 'missing'), noInstalls()), undefined);
});

test('reads a 2026-style project (edu.wpi.first plugin, frcYear, WPILibNewCommands)', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': JSON.stringify({ currentLanguage: 'java', projectYear: '2026', teamNumber: 1234 }),
        'build.gradle': 'plugins {\n    id "java"\n    id "edu.wpi.first.GradleRIO" version "2026.1.1"\n}\n',
        'vendordeps/WPILibNewCommands.json': vendordepJson({
            fileName: 'WPILibNewCommands.json', name: 'WPILib-New-Commands', frcYear: '2026', uuid: 'abc',
            javaDependencies: [{ groupId: 'edu.wpi.first.wpilibNewCommands', artifactId: 'wpilibNewCommands-java', version: 'wpilib' }]
        }),
        'vendordeps/Phoenix6.json': vendordepJson({ fileName: 'Phoenix6.json', name: 'CTRE-Phoenix (v6)', version: '26.1.0', frcYear: '2026' }),
        'src/main/java/frc/robot/Robot.java': 'package frc.robot;\n\n/** extends Nothing. */\npublic class Robot extends edu.wpi.first.wpilibj.TimedRobot {\n}\n'
    });
    const info = await detectFrcProject(workspace, noInstalls());
    assert.equal(info?.projectYear, '2026');
    assert.equal(info?.teamNumber, 1234);
    assert.equal(info?.gradleRioVersion, '2026.1.1');
    assert.equal(info?.commandsVersion, 'v2');
    assert.deepEqual(info?.vendordeps.map(dep => [dep.name, dep.version, dep.year]), [['CTRE-Phoenix (v6)', '26.1.0', '2026'], ['WPILib-New-Commands', '1.0.0', '2026']]);
    assert.equal(info?.robotBaseClass, 'TimedRobot');
    assert.equal(info?.robotBaseClassQualified, 'edu.wpi.first.wpilibj.TimedRobot');
});

test('reads the GradleRIO version from a Kotlin build script', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, { 'build.gradle.kts': 'plugins {\n    java\n    id("edu.wpi.first.GradleRIO") version "2025.3.2"\n}\n' });
    const info = await detectFrcProject(workspace, noInstalls());
    assert.equal(info?.gradleRioVersion, '2025.3.2');
    assert.equal(info?.projectYear, undefined);
    assert.match(info?.warnings.join('\n') ?? '', /wpilib_preferences\.json is missing/);
});

test('tolerates broken and missing files', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': '{ "projectYear": "2027_alpha7", ',
        'vendordeps/Broken.json': 'not json',
        'vendordeps/Array.json': '[1, 2, 3]',
        'vendordeps/Sparse.json': '{}',
        'vendordeps/readme.txt': 'ignored',
        'src/main/java/Robot.java': 'class Robot {'
    });
    const info = await detectFrcProject(workspace, noInstalls());
    assert.ok(info);
    assert.equal(info.projectYear, undefined);
    assert.equal(info.teamNumber, undefined);
    assert.equal(info.gradleRioVersion, undefined);
    assert.equal(info.robotBaseClass, undefined);
    assert.equal(info.commandsVersion, 'none');
    assert.deepEqual(info.vendordeps.map(dep => [dep.name, dep.version, dep.year]), [['Sparse', 'unknown', undefined]]);
    const warnings = info.warnings.join('\n');
    assert.match(warnings, /wpilib_preferences\.json is not valid JSON/);
    assert.match(warnings, /build\.gradle is missing/);
    assert.match(warnings, /vendordeps\/Broken\.json is not valid JSON/);
    assert.match(warnings, /vendordeps\/Array\.json is not valid JSON/);
});

test('an unset team number (-1) is reported as undefined', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': JSON.stringify({ currentLanguage: 'java', projectYear: '2027_alpha7', teamNumber: -1 }),
        'build.gradle': GRADLE_2027
    });
    assert.equal((await detectFrcProject(workspace, noInstalls()))?.teamNumber, undefined);
});

test('finds a robot class that is not called Robot', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': PREFERENCES_2027,
        'build.gradle': GRADLE_2027,
        'src/main/java/first/Main.java': 'package first;\npublic final class Main {}\n',
        'src/main/java/first/Helper.java': 'package first;\nclass Helper extends Thread {}\n',
        'src/main/java/first/robot/Sparky.java': lines(
            'package first.robot;',
            '',
            'import org.wpilib.framework.OpModeRobot;',
            '',
            '// class Sparky extends Wrong',
            'public class Sparky extends OpModeRobot {',
            '}'
        )
    });
    const info = await detectFrcProject(workspace, noInstalls());
    assert.equal(info?.robotBaseClass, 'OpModeRobot');
    assert.equal(info?.robotBaseClassQualified, 'org.wpilib.framework.OpModeRobot');
    assert.equal(info?.robotClassFile, path.join('src', 'main', 'java', 'first', 'robot', 'Sparky.java'));
});

test('detects the commands version from the vendordeps', async () => {
    const dir = makeTempDir();
    const v2 = vendordepJson({
        fileName: 'CommandsV2.json', name: 'Commands V2', wpilibYear: '2027_alpha7',
        javaDependencies: [{ groupId: 'org.wpilib.commandsv2', artifactId: 'commandsv2-java' }]
    });
    const v3 = vendordepJson({
        fileName: 'CommandsV3.json', name: 'Commands v3', wpilibYear: '2027_alpha7',
        javaDependencies: [{ groupId: 'org.wpilib', artifactId: 'commandsv3-java' }]
    });
    const other = vendordepJson({ fileName: 'REVLib.json', name: 'REVLib', wpilibYear: '2027_alpha7' });

    writeFiles(dir, {
        'none/REVLib.json': other,
        'v2/CommandsV2.json': v2,
        'v3/CommandsV3.json': v3,
        'v3/REVLib.json': other,
        'both/CommandsV2.json': v2,
        'both/CommandsV3.json': v3
    });
    assert.equal(detectCommandsVersion(await readVendordepFolder(path.join(dir, 'none'))), 'none');
    assert.equal(detectCommandsVersion(await readVendordepFolder(path.join(dir, 'v2'))), 'v2');
    assert.equal(detectCommandsVersion(await readVendordepFolder(path.join(dir, 'v3'))), 'v3');
    assert.equal(detectCommandsVersion(await readVendordepFolder(path.join(dir, 'both'))), 'both');
    assert.equal(detectCommandsVersion(await readVendordepFolder(path.join(dir, 'missing'))), 'none');
});

test('warns when a vendordep targets another year or both command libraries are installed', async () => {
    const workspace = makeTempDir();
    writeFiles(workspace, {
        '.wpilib/wpilib_preferences.json': PREFERENCES_2027,
        'build.gradle': GRADLE_2027,
        'vendordeps/CommandsV2.json': vendordepJson({ fileName: 'CommandsV2.json', name: 'Commands V2', wpilibYear: '2027_alpha7' }),
        'vendordeps/CommandsV3.json': vendordepJson({ fileName: 'CommandsV3.json', name: 'Commands v3', wpilibYear: '2027_alpha7' }),
        'vendordeps/Old.json': vendordepJson({ fileName: 'Old.json', name: 'OldLib', frcYear: '2025' })
    });
    const info = await detectFrcProject(workspace, noInstalls());
    assert.equal(info?.commandsVersion, 'both');
    const warnings = info?.warnings.join('\n') ?? '';
    assert.match(warnings, /Commands v2 and Commands v3 vendordeps are installed/);
    assert.match(warnings, /"OldLib" targets 2025 but the project year is 2027_alpha7/);
});
