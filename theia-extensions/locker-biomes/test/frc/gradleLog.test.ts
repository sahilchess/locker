// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { condenseGradleLog, parseGradleLog } from '../../src/node/frc/index.js';
import { parseJUnitFailures } from '../../src/node/frc/testResults.js';
import { readAsset } from './helpers.js';

// Captured from real `./gradlew build` runs of the robot-2027 fixture (Gradle 9.4.1, GradleRIO 2027.0.0-alpha-7).
// Only the project path was replaced.
const PROJECT = '/home/student/robot-2027';
const compileFail = (): string => readAsset('compile-fail.stdout.txt') + readAsset('compile-fail.stderr.txt');

test('condenses a failed compile to path:line: message', () => {
    const text = condenseGradleLog(compileFail(), { success: false, projectRoot: PROJECT, headline: 'BUILD FAILED in 21s (exit code 1)' });
    assert.equal(text, [
        'BUILD FAILED in 21s (exit code 1)',
        'Failed task: :compileJava',
        '2 compiler errors:',
        'src/main/java/first/robot/Robot.java:9: package edu.wpi.first.math.controller does not exist',
        '    import edu.wpi.first.math.controller.PIDController;',
        'src/main/java/first/robot/Robot.java:22: cannot find symbol (symbol: class PIDController; location: class Robot)',
        '    private final PIDController armController = new PIDController(1.0, 0.0, 0.0);'
    ].join('\n'));
});

test('counts each compiler error once although Gradle prints it twice, in any stream order', () => {
    const stderrFirst = readAsset('compile-fail.stderr.txt') + readAsset('compile-fail.stdout.txt');
    for (const log of [compileFail(), stderrFirst]) {
        const summary = parseGradleLog(log, PROJECT);
        assert.deepEqual(summary.errors.map(error => `${error.file}:${error.line}`), ['src/main/java/first/robot/Robot.java:9', 'src/main/java/first/robot/Robot.java:22']);
        assert.deepEqual(summary.errors[1].details, ['symbol: class PIDController', 'location: class Robot']);
        assert.deepEqual(summary.failedTasks, [':compileJava']);
        assert.equal(summary.reportedSuccess, false);
    }
});

test('keeps absolute paths when no project root is given', () => {
    const text = condenseGradleLog(compileFail(), { success: false });
    assert.match(text, /^BUILD FAILED\n/);
    assert.match(text, /\n\/home\/student\/robot-2027\/src\/main\/java\/first\/robot\/Robot\.java:9: package/);
});

test('lists failed tests with their messages', () => {
    const testMessages = parseJUnitFailures(readAsset('TEST-first.robot.ArmMathTest.xml'));
    assert.deepEqual([...testMessages.entries()], [
        ['ArmMathTest > throwsWhenNotZeroed()', 'java.lang.IllegalStateException: arm not zeroed'],
        ['ArmMathTest > wrapsAngle()', 'org.opentest4j.AssertionFailedError: expected: <90.0> but was: <91.0>']
    ]);
    const text = condenseGradleLog(readAsset('test-fail.txt'), { success: false, projectRoot: PROJECT, testMessages });
    assert.equal(text, [
        'BUILD FAILED',
        'Failed task: :test',
        '2 failed tests (3 tests completed, 2 failed):',
        'ArmMathTest > throwsWhenNotZeroed(): java.lang.IllegalStateException at ArmMathTest.java:20',
        '    java.lang.IllegalStateException: arm not zeroed',
        'ArmMathTest > wrapsAngle(): org.opentest4j.AssertionFailedError at ArmMathTest.java:15',
        '    org.opentest4j.AssertionFailedError: expected: <90.0> but was: <91.0>'
    ].join('\n'));
    // Without the XML reports the names and locations are still there.
    assert.match(condenseGradleLog(readAsset('test-fail.txt'), { success: false }), /ArmMathTest > wrapsAngle\(\): org\.opentest4j\.AssertionFailedError at ArmMathTest\.java:15$/);
});

test('reports success in one line', () => {
    const log = readAsset('success.txt');
    assert.equal(parseGradleLog(log).reportedSuccess, true);
    assert.equal(condenseGradleLog(log, { success: true, headline: 'BUILD SUCCESSFUL in 48s' }), 'BUILD SUCCESSFUL in 48s');
});

test('shows a few warnings on success and only counts them on failure', () => {
    const warning = (line: number): string =>
        `/p/src/Robot.java:${line}: warning: [removal] stop() in Motor has been deprecated and marked for removal\n    motor.stop();\n         ^\n`;
    const warnings = [1, 2, 3, 4, 5].map(warning).join('');
    const success = condenseGradleLog(`${warnings}5 warnings\nBUILD SUCCESSFUL in 3s\n`, { success: true, projectRoot: '/p' });
    assert.match(success, /^BUILD SUCCESSFUL\n5 compiler warnings \(first 3 shown\):\nsrc\/Robot\.java:1: \[removal\] stop\(\) in Motor/);
    assert.ok(!success.includes('Robot.java:4'));
    const failure = condenseGradleLog(`${warnings}/p/src/Robot.java:9: error: ';' expected\n    int x\n         ^\n1 error\n`, { success: false, projectRoot: '/p' });
    assert.match(failure, /1 compiler error:\nsrc\/Robot\.java:9: ';' expected\n    int x\n\(5 compiler warnings not shown\)$/);
});

test('falls back to "What went wrong" for failures that are not compile or test errors', () => {
    const log = [
        '> Task :compileJava UP-TO-DATE',
        '',
        'FAILURE: Build failed with an exception.',
        '',
        '* What went wrong:',
        "Execution failed for task ':checkVendorDeps'.",
        '> Users can not have both Commands v2 and Commands v3 vendordeps in their robot program.',
        '',
        '* Try:',
        '> Run with --stacktrace option to get the stack trace.',
        '',
        'BUILD FAILED in 2s'
    ].join('\n');
    const text = condenseGradleLog(log, { success: false });
    assert.equal(text, [
        'BUILD FAILED',
        'What went wrong:',
        "Execution failed for task ':checkVendorDeps'.",
        '> Users can not have both Commands v2 and Commands v3 vendordeps in their robot program.'
    ].join('\n'));
});

test('shows the end of the output when nothing is recognised', () => {
    const lines = Array.from({ length: 40 }, (_unused, index) => `line ${index + 1}`);
    const text = condenseGradleLog(lines.join('\n'), { success: false });
    assert.match(text, /No compiler errors or failed tests were recognised/);
    assert.ok(text.includes('line 40') && text.includes('line 26') && !text.includes('line 25\n'));
    assert.equal(condenseGradleLog('', { success: false }).split('\n')[0], 'BUILD FAILED');
});

test('reads gcc-style diagnostics with a column and Windows paths', () => {
    const summary = parseGradleLog([
        "src/main/cpp/Robot.cpp:12:5: error: use of undeclared identifier 'motor'",
        '  motor.Set(1);',
        '  ^',
        'C:\\Users\\kid\\robot\\src\\main\\java\\Robot.java:7: error: incompatible types: String cannot be converted to int',
        '    int x = "three";',
        '            ^',
        ''
    ].join('\n'));
    assert.deepEqual(summary.errors.map(error => [error.file, error.line, error.message, error.codeLine]), [
        ['src/main/cpp/Robot.cpp', 12, "use of undeclared identifier 'motor'", 'motor.Set(1);'],
        ['C:\\Users\\kid\\robot\\src\\main\\java\\Robot.java', 7, 'incompatible types: String cannot be converted to int', 'int x = "three";']
    ]);
});

test('never returns more than the limit, however long the log', () => {
    const errors = Array.from({ length: 400 }, (_unused, index) => [
        `/p/src/main/java/frc/robot/subsystems/Drivetrain.java:${index + 1}: error: cannot find symbol`,
        `    motor${index}.set(1.0);`,
        '    ^',
        `  symbol:   variable motor${index}`,
        '  location: class Drivetrain',
        ''
    ].join('\n')).join('');
    const log = `> Task :compileJava FAILED\n${errors}400 errors\n\nFAILURE: Build failed with an exception.\n`;
    assert.ok(log.length > 60000);
    const text = condenseGradleLog(log, { success: false, projectRoot: '/p' });
    assert.ok(text.length <= 4000, `${text.length} characters`);
    assert.deepEqual(text.split('\n').slice(0, 5), [
        'BUILD FAILED',
        'Failed task: :compileJava',
        '400 compiler errors:',
        'src/main/java/frc/robot/subsystems/Drivetrain.java:1: cannot find symbol (symbol: variable motor0; location: class Drivetrain)',
        '    motor0.set(1.0);'
    ]);
    assert.match(text, /\[\d+ more entries left out to keep this short\. Fix these first, then build again\.\]$/);
    const small = condenseGradleLog(log, { success: false, projectRoot: '/p', maxChars: 500 });
    assert.ok(small.length <= 500);
    // A very long source line is dropped rather than shown.
    const longLine = condenseGradleLog(`/p/A.java:1: error: oops\n    ${'x'.repeat(500)}\n    ^\n`, { success: false, projectRoot: '/p' });
    assert.match(longLine, /A\.java:1: oops$/);
});
