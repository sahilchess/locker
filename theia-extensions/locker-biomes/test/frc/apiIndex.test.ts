// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { after, before, test } from 'node:test';
import { clearSourceIndexCache, formatApiSearchResult, parseApiQuery, searchWpilibApi } from '../../src/node/frc/index.js';
import { findSourceJars, indexSourceJar } from '../../src/node/frc/sourceJars.js';
import { hasUnzip, lines, makeTempDir, realInstall, removeTempDirs, writeJar } from './helpers.js';

const unzipMissing = hasUnzip() ? false : 'unzip is not installed';
let install = '';

function widget(index: number): string {
    return lines(
        'package org.wpilib.demo.widgets;',
        '',
        `/** Widget number ${index}. */`,
        `public class Widget${index} {`,
        '  /**',
        `   * Spins widget ${index}.`,
        '   *',
        '   * @param turns how many turns',
        '   */',
        '  public void spin(double turns) {}',
        '}'
    );
}

const MECHANISM = lines(
    'package org.wpilib.demo;',
    '',
    '/** Base of every mechanism. */',
    'public abstract class Mechanism implements Stoppable {',
    '  /** Stops all motion. */',
    '  public void stop() {}',
    '}'
);

const STOPPABLE = lines(
    'package org.wpilib.demo;',
    '',
    '/** Can be stopped. */',
    'public interface Stoppable {',
    '  /**',
    '   * Stops, then runs something.',
    '   *',
    '   * @param after what to run',
    '   */',
    '  default void stopThen(Runnable after) {}',
    '}'
);

const ARM = lines(
    'package org.wpilib.demo.arm;',
    '',
    'import org.wpilib.demo.Mechanism;',
    '',
    '/** Moves an arm. It has two joints. */',
    'public class Arm extends Mechanism {',
    '  /** Fastest allowed speed. */',
    '  public static final double kMaxSpeed = 2.5;',
    '',
    '  /**',
    '   * Moves to an angle.',
    '   *',
    '   * @param degrees the target',
    '   * @return true when done',
    '   */',
    '  public boolean moveTo(double degrees) { return true; }',
    '',
    '  /** Moves to an angle, slowly. */',
    '  public boolean moveTo(double degrees, double maxSpeed) { return true; }',
    '',
    '  public double getAngle() { return 0; }',
    '',
    '  private void secret() {}',
    '',
    '  /** Arm positions. */',
    '  public enum Preset { /** Down. */ STOWED, /** Up. */ RAISED }',
    '}'
);

before(() => {
    if (unzipMissing) {
        return;
    }
    // A made-up WPILib install with two robot libraries and one third-party jar.
    install = path.join(makeTempDir(), '2099');
    const demoFiles: Record<string, string> = {
        'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n',
        'org/wpilib/demo/package-info.java': '/** Demo. */\npackage org.wpilib.demo;\n',
        'org/wpilib/demo/Mechanism.java': MECHANISM,
        'org/wpilib/demo/Stoppable.java': STOPPABLE,
        'org/wpilib/demo/arm/Arm.java': ARM
    };
    for (let i = 1; i <= 8; i++) {
        demoFiles[`org/wpilib/demo/widgets/Widget${i}.java`] = widget(i);
    }
    writeJar(path.join(install, 'maven', 'org', 'wpilib', 'demo', 'demo-java', '1.0', 'demo-java-1.0-sources.jar'), demoFiles);
    writeJar(path.join(install, 'maven', 'org', 'wpilib', 'other', 'other-java', '1.0', 'other-java-1.0-sources.jar'), {
        'org/wpilib/other/Arm.java': lines('package org.wpilib.other;', '', '/** A different arm. */', 'public class Arm {', '  public void wave() {}', '}')
    });
    writeJar(path.join(install, 'maven', 'com', 'tooling', 'buildtool', '3.1', 'buildtool-3.1-sources.jar'), {
        'com/tooling/Arm.java': lines(
            'package com.tooling;', '', '/** Build tooling, not robot code. */', 'public class Arm {', '  public boolean moveTo(double degrees) { return false; }', '}'),
        'com/tooling/Crane.java': lines('package com.tooling;', '', 'public class Crane {', '  /** Lifts. */', '  public void hoist() {}', '}')
    });
});

after(() => {
    clearSourceIndexCache();
    removeTempDirs();
});

test('parses the supported query shapes', () => {
    assert.deepEqual(parseApiQuery('PIDController'), { packageName: undefined, className: 'PIDController', memberName: undefined });
    assert.deepEqual(parseApiQuery(' PIDController.calculate '), { packageName: undefined, className: 'PIDController', memberName: 'calculate' });
    assert.deepEqual(parseApiQuery('PIDController#calculate(double, double)'), { packageName: undefined, className: 'PIDController', memberName: 'calculate' });
    assert.deepEqual(parseApiQuery('PIDController::calculate'), { packageName: undefined, className: 'PIDController', memberName: 'calculate' });
    assert.deepEqual(parseApiQuery('org.wpilib.math.controller.PIDController'), { packageName: 'org.wpilib.math.controller', className: 'PIDController', memberName: undefined });
    assert.deepEqual(parseApiQuery('new Matrix<N2, N2>()'), { packageName: undefined, className: 'Matrix', memberName: undefined });
    assert.deepEqual(parseApiQuery('DriverStation.Alliance.Red'), { packageName: undefined, className: 'DriverStation', memberName: 'Red' });
    assert.deepEqual(parseApiQuery('`setThrottle`'), { memberName: 'setThrottle' });
    assert.deepEqual(parseApiQuery('org.wpilib.math'), { packageName: 'org.wpilib.math' });
    assert.equal(parseApiQuery(''), undefined);
    assert.equal(parseApiQuery('how do I drive?'), undefined);
});

test('finds a class with its package, jar and summary', { skip: unzipMissing }, async () => {
    const result = await searchWpilibApi(install, 'Arm');
    // The robot libraries win; the build-tooling Arm is left out.
    assert.deepEqual(result.classes.map(match => match.qualifiedName), ['org.wpilib.demo.arm.Arm', 'org.wpilib.other.Arm']);
    const [arm] = result.classes;
    assert.equal(arm.packageName, 'org.wpilib.demo.arm');
    assert.equal(arm.kind, 'class');
    assert.equal(path.basename(arm.jar), 'demo-java-1.0-sources.jar');
    assert.equal(arm.artifact, 'demo-java');
    assert.equal(arm.summary, 'Moves an arm.');
    assert.equal(arm.declaration, 'public class Arm extends Mechanism');
    assert.deepEqual(arm.overview.map(member => member.signature), [
        'public boolean moveTo(double degrees)', 'public boolean moveTo(double degrees, double maxSpeed)', 'public double getAngle()',
        'public static final double kMaxSpeed = 2.5', 'public enum Preset'
    ]);
    assert.equal(result.truncated, false);
});

test('returns every overload of a member with its Javadoc', { skip: unzipMissing }, async () => {
    const result = await searchWpilibApi(install, 'Arm.moveTo');
    const [arm] = result.classes;
    assert.equal(arm.qualifiedName, 'org.wpilib.demo.arm.Arm');
    assert.deepEqual(arm.members.map(member => [member.signature, member.doc]), [
        ['public boolean moveTo(double degrees)', 'Moves to an angle.\n@param degrees the target\n@return true when done'],
        ['public boolean moveTo(double degrees, double maxSpeed)', 'Moves to an angle, slowly.']
    ]);
    // The other Arm has no moveTo: it is listed after, with a note instead of a guess.
    assert.equal(result.classes[1].qualifiedName, 'org.wpilib.other.Arm');
    assert.equal(result.classes[1].memberFound, false);
    assert.match(result.classes[1].notes.join(' '), /no member named "moveTo"/);
});

test('finds fields, nested types and their constants', { skip: unzipMissing }, async () => {
    const field = (await searchWpilibApi(install, 'org.wpilib.demo.arm.Arm.kMaxSpeed')).classes[0].members[0];
    assert.deepEqual([field.kind, field.signature, field.doc], ['field', 'public static final double kMaxSpeed = 2.5', 'Fastest allowed speed.']);
    const constant = (await searchWpilibApi(install, 'Arm.Preset.RAISED')).classes[0].members[0];
    assert.deepEqual([constant.kind, constant.name, constant.doc, constant.declaredIn], ['constant', 'RAISED', 'Up.', 'Arm.Preset']);
    // A nested type asked for by its own name is found inside its outer class.
    const nested = await searchWpilibApi(install, 'Preset');
    assert.equal(nested.classes[0].qualifiedName, 'org.wpilib.demo.arm.Arm');
    assert.equal(nested.classes[0].members[0].signature, 'public enum Preset');
    assert.match(nested.notes.join(' '), /not a top-level class/);
});

test('finds members inherited from a superclass or an interface', { skip: unzipMissing }, async () => {
    const stop = (await searchWpilibApi(install, 'Arm.stop')).classes[0].members[0];
    assert.equal(stop.signature, 'public void stop()');
    assert.equal(stop.inheritedFrom, 'org.wpilib.demo.Mechanism');
    const stopThen = (await searchWpilibApi(install, 'Arm.stopThen')).classes[0].members[0];
    assert.equal(stopThen.signature, 'default void stopThen(Runnable after)');
    assert.equal(stopThen.inheritedFrom, 'org.wpilib.demo.Stoppable');
});

test('searches every class for a bare member name and caps the result', { skip: unzipMissing }, async () => {
    const result = await searchWpilibApi(install, 'spin');
    assert.equal(result.totalClasses, 8);
    assert.equal(result.classes.length, 5);
    assert.equal(result.truncated, true);
    assert.deepEqual(result.otherClasses, ['org.wpilib.demo.widgets.Widget6', 'org.wpilib.demo.widgets.Widget7', 'org.wpilib.demo.widgets.Widget8']);
    assert.equal(result.classes[0].members[0].signature, 'public void spin(double turns)');
    assert.equal(result.classes[0].members[0].doc, 'Spins widget 1.\n@param turns how many turns');

    const formatted = formatApiSearchResult(result);
    assert.equal(formatted.truncated, true);
    assert.match(formatted.text, /Showing 5 of 8 matching classes\. Others: org\.wpilib\.demo\.widgets\.Widget6/);
    assert.match(formatted.text, /\[Results were cut to fit\./);

    const two = await searchWpilibApi(install, 'spin', { maxClasses: 2 });
    assert.equal(two.classes.length, 2);
    assert.equal(two.otherClasses.length, 6);
});

test('only falls back to third-party jars when robot libraries have nothing', { skip: unzipMissing }, async () => {
    const robot = await searchWpilibApi(install, 'moveTo');
    assert.deepEqual(robot.classes.map(match => match.qualifiedName), ['org.wpilib.demo.arm.Arm']);
    const tooling = await searchWpilibApi(install, 'hoist');
    assert.deepEqual(tooling.classes.map(match => match.qualifiedName), ['com.tooling.Crane']);
});

test('says so when a class moved package, is missing, or lacks the member', { skip: unzipMissing }, async () => {
    const moved = await searchWpilibApi(install, 'edu.wpi.first.demo.Arm.moveTo');
    assert.equal(moved.classes[0].qualifiedName, 'org.wpilib.demo.arm.Arm');
    assert.match(moved.notes.join(' '), /no Arm in package edu\.wpi\.first\.demo/);

    const missingMember = await searchWpilibApi(install, 'Mechanism.setSpeed');
    assert.equal(missingMember.classes[0].memberFound, false);
    assert.match(missingMember.classes[0].notes.join(' '), /Mechanism has no member named "setSpeed"/);
    assert.deepEqual(missingMember.classes[0].overview.map(member => member.name), ['stop']);

    const close = await searchWpilibApi(install, 'Arm.move');
    assert.match(close.classes[0].notes.join(' '), /Closest names/);
    assert.deepEqual(close.classes[0].members.map(member => member.name), ['moveTo', 'moveTo']);

    const missingClass = await searchWpilibApi(install, 'ArmSubsystem.moveTo');
    assert.match(missingClass.notes.join(' '), /No class named "ArmSubsystem"/);
    assert.deepEqual(missingClass.classes.map(match => match.qualifiedName), ['org.wpilib.demo.arm.Arm']);
    assert.deepEqual(missingClass.similarClasses, ['org.wpilib.demo.arm.Arm', 'org.wpilib.other.Arm']);

    const nothing = await searchWpilibApi(install, 'zzzNothing');
    assert.deepEqual(nothing.classes, []);
    assert.match(formatApiSearchResult(nothing).text, /Nothing named "zzzNothing"/);

    const badQuery = await searchWpilibApi(install, 'what is a PID?');
    assert.match(badQuery.notes.join(' '), /Could not read the query/);
});

test('lists the classes of a package and suggests close class names', { skip: unzipMissing }, async () => {
    const listing = await searchWpilibApi(install, 'org.wpilib.demo.widgets');
    const widgets = [1, 2, 3, 4, 5, 6, 7, 8].map(index => `Widget${index}`);
    assert.deepEqual(listing.packages, [{ packageName: 'org.wpilib.demo.widgets', classNames: widgets }]);
    const close = await searchWpilibApi(install, 'Widg');
    assert.match(close.notes.join(' '), /No class named "Widg".*Closest class names/);
    assert.equal(close.classes.length, 5);
    assert.equal(close.truncated, true);
    assert.equal(close.classes[0].overview.length, 0);
});

test('flags classes from a library the project must not use and ranks them last', { skip: unzipMissing }, async () => {
    const result = await searchWpilibApi(install, 'Arm', { artifactWarnings: { 'demo-java': 'Conflicts with this project.' } });
    assert.deepEqual(result.classes.map(match => match.qualifiedName), ['org.wpilib.other.Arm', 'org.wpilib.demo.arm.Arm']);
    assert.deepEqual(result.classes[1].notes, ['Conflicts with this project.']);
    assert.match(formatApiSearchResult(result).text, /Note: Conflicts with this project\./);
});

test('keeps the formatted text under the limit and says when it was cut', { skip: unzipMissing }, async () => {
    const result = await searchWpilibApi(install, 'Arm');
    const full = formatApiSearchResult(result);
    assert.equal(full.truncated, false);
    const start = [
        '## org.wpilib.demo.arm.Arm',
        'class from demo-java-1.0-sources.jar',
        'Moves an arm.',
        'public class Arm extends Mechanism',
        '- public boolean moveTo(double degrees)',
        ''
    ].join('\n');
    assert.equal(full.text.slice(0, start.length), start);
    for (const limit of [600, 300, 120]) {
        const cut = formatApiSearchResult(result, limit);
        assert.ok(cut.text.length <= limit, `${cut.text.length} > ${limit}`);
        assert.equal(cut.truncated, true);
        assert.match(cut.text, /\[Results were cut to fit\./);
    }
});

test('lists each jar once and reuses the list until the cache is cleared', { skip: unzipMissing }, async () => {
    const jars = await findSourceJars(path.join(install, 'maven'));
    assert.deepEqual(jars.map(jar => [jar.artifact, jar.group, jar.rank]), [
        ['demo-java', 'org.wpilib.demo', 0], ['other-java', 'org.wpilib.other', 0], ['buildtool', 'com.tooling', 2]
    ]);
    const first = await indexSourceJar(jars[0]);
    assert.equal(await indexSourceJar(jars[0]), first);
    assert.equal(first.classes.length, 11);
    assert.ok(!first.classes.some(indexed => indexed.name === 'package-info'));
    clearSourceIndexCache();
    assert.notEqual(await indexSourceJar(jars[0]), first);
});

test('reports an install without sources and a cancelled search', { skip: unzipMissing }, async () => {
    const empty = await searchWpilibApi(makeTempDir(), 'Arm');
    assert.match(empty.notes.join(' '), /No Java sources jars were found/);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(searchWpilibApi(install, 'spin', { signal: controller.signal }), { name: 'AbortError' });
});

test('real install: PIDController is under org.wpilib and has calculate()', async t => {
    const real = await realInstall();
    if (!real || unzipMissing) {
        t.skip('WPILib 2027_alpha7 (or unzip) is not installed');
        return;
    }
    const byClass = await searchWpilibApi(real.path, 'PIDController');
    const pid = byClass.classes[0];
    assert.match(pid.qualifiedName, /^org\.wpilib\.[\w.]+\.PIDController$/);
    assert.match(path.basename(pid.jar), /-sources\.jar$/);
    assert.ok(pid.jar.startsWith(real.path));
    assert.ok(pid.summary.length > 0);
    assert.ok(pid.overview.some(member => member.name === 'calculate'));

    const byMember = await searchWpilibApi(real.path, 'PIDController.calculate');
    const calculate = byMember.classes[0].members;
    assert.ok(calculate.length >= 1);
    for (const member of calculate) {
        assert.match(member.signature, /^public double calculate\(double \w+(, double \w+)?\)$/);
        assert.match(member.doc, /@return/);
    }
    const text = formatApiSearchResult(byMember).text;
    assert.ok(text.length <= 6000);
    assert.match(text, /## org\.wpilib\.[\w.]+\.PIDController/);
});

test('real install: bare member names and inherited members resolve', async t => {
    const real = await realInstall();
    if (!real || unzipMissing) {
        t.skip('WPILib 2027_alpha7 (or unzip) is not installed');
        return;
    }
    const throttle = await searchWpilibApi(real.path, 'setThrottle');
    assert.ok(throttle.classes.length >= 1);
    assert.ok(throttle.classes.every(match => match.members.every(member => member.name === 'setThrottle')));
    assert.ok(throttle.classes.every(match => match.qualifiedName.startsWith('org.wpilib.')));

    const inherited = await searchWpilibApi(real.path, 'TimedRobot.robotPeriodic');
    assert.match(inherited.classes[0].members[0].inheritedFrom ?? '', /^org\.wpilib\.[\w.]+$/);

    const oldPackage = await searchWpilibApi(real.path, 'edu.wpi.first.math.controller.PIDController');
    assert.match(oldPackage.notes.join(' '), /no PIDController in package edu\.wpi\.first\.math\.controller/);
    assert.match(oldPackage.classes[0].qualifiedName, /^org\.wpilib\./);
});
