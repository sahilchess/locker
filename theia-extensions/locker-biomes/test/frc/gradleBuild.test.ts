// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { runGradleBuild } from '../../src/node/frc/index.js';
import { fixturePath, makeTempDir, MARKER_STATE, plantSecretMarker, realInstall, removeTempDirs, writeFiles } from './helpers.js';

after(removeTempDirs);

// The fake wrappers are shell scripts, so these tests only run where `sh` exists.
const notPosix = process.platform === 'win32' ? 'needs a POSIX shell' : false;

/** A project whose `gradlew` is a shell script, so the runner can be tested without Gradle. */
function fakeProject(script: string): string {
    const root = makeTempDir();
    // Deliberately not executable: the runner must cope with a wrapper that lost its executable bit.
    writeFiles(root, { gradlew: `#!/bin/sh\n${script}\n` });
    return root;
}

test('runs the wrapper with JAVA_HOME set and condenses a failure', { skip: notPosix }, async () => {
    const root = fakeProject([
        'echo "$JAVA_HOME" > java_home.txt',
        'echo "$@" > args.txt',
        'command -v java > java_path.txt',
        'echo "> Task :compileJava FAILED"',
        'echo "$PWD/src/main/java/Robot.java:7: error: cannot find symbol" >&2',
        'echo "    Talon motor;" >&2',
        'echo "    ^" >&2',
        'echo "  symbol:   class Talon" >&2',
        'echo "1 error" >&2',
        'exit 1'
    ].join('\n'));
    const jdk = path.join(makeTempDir(), 'jdk');
    writeFiles(jdk, { 'bin/java': '#!/bin/sh\n' });
    fs.chmodSync(path.join(jdk, 'bin', 'java'), 0o755);

    const result = await runGradleBuild({ projectRoot: root, javaHome: jdk, extraArgs: ['--offline'] });
    assert.equal(result.success, false);
    assert.equal(result.exitCode, 1);
    assert.equal(result.timedOut, false);
    assert.equal(result.aborted, false);
    const [headline, ...rest] = result.summary.split('\n');
    assert.match(headline, /^BUILD FAILED in [\d.]+s \(exit code 1\)$/);
    assert.deepEqual(rest, [
        'Failed task: :compileJava',
        '1 compiler error:',
        'src/main/java/Robot.java:7: cannot find symbol (symbol: class Talon)',
        '    Talon motor;'
    ]);
    assert.equal(fs.readFileSync(path.join(root, 'java_home.txt'), 'utf8').trim(), jdk);
    assert.equal(fs.readFileSync(path.join(root, 'args.txt'), 'utf8').trim(), 'build --console=plain --offline');
    assert.equal(fs.readFileSync(path.join(root, 'java_path.txt'), 'utf8').trim(), path.join(jdk, 'bin', 'java'));
});

test('starts from the given environment instead of process.env', { skip: notPosix }, async t => {
    t.after(plantSecretMarker());
    const root = fakeProject(`echo "${MARKER_STATE}|$ONLY_IN_CALL|\${HOME:+set}|$JAVA_HOME|$PATH" > env.txt`);
    const seen = (): string[] => fs.readFileSync(path.join(root, 'env.txt'), 'utf8').trim().split('|');
    const jdk = path.join(makeTempDir(), 'jdk');
    const basePath = process.env.PATH ?? '';

    // Only what is in `env` (plus the JDK) reaches the build: not the marker, and not HOME either.
    const result = await runGradleBuild({ projectRoot: root, javaHome: jdk, env: { PATH: basePath, ONLY_IN_CALL: 'yes' } });
    assert.equal(result.exitCode, 0, result.summary);
    assert.deepEqual(seen(), ['', 'yes', '', jdk, `${path.join(jdk, 'bin')}${path.delimiter}${basePath}`]);

    // Without `env` the build gets this process's environment, as before.
    await runGradleBuild({ projectRoot: root });
    assert.deepEqual(seen().slice(0, 3), ['set', '', process.env.HOME ? 'set' : '']);
});

test('reports success', { skip: notPosix }, async () => {
    const root = fakeProject('echo "> Task :build"\necho "BUILD SUCCESSFUL in 1s"');
    const result = await runGradleBuild({ projectRoot: root, tasks: ['build', 'test'] });
    assert.equal(result.success, true);
    assert.equal(result.exitCode, 0);
    assert.match(result.summary, /^BUILD SUCCESSFUL in [\d.]+s$/);
});

test('adds failure messages from the JUnit reports of this run', { skip: notPosix }, async () => {
    const xml = '<testsuite name="frc.ArmTest"><testcase name="holds()" classname="frc.ArmTest" time="0.1">\n'
        + '<failure message="expected: &lt;1&gt; but was: &lt;2&gt;" type="x">stack</failure></testcase></testsuite>';
    const root = fakeProject([
        'mkdir -p build/test-results/test',
        `cat > build/test-results/test/TEST-frc.ArmTest.xml <<'XML'\n${xml}\nXML`,
        'echo "ArmTest > holds() FAILED"',
        'echo "    org.opentest4j.AssertionFailedError at ArmTest.java:9"',
        'echo "1 test completed, 1 failed"',
        'echo "> Task :test FAILED"',
        'exit 1'
    ].join('\n'));
    const result = await runGradleBuild({ projectRoot: root });
    assert.deepEqual(result.summary.split('\n').slice(2), [
        '1 failed test (1 test completed, 1 failed):',
        'ArmTest > holds(): org.opentest4j.AssertionFailedError at ArmTest.java:9',
        '    expected: <1> but was: <2>'
    ]);
});

test('stops the build at the timeout', { skip: notPosix }, async () => {
    const root = fakeProject('echo "> Task :compileJava"\nsleep 30\necho "should never print"');
    const started = Date.now();
    const result = await runGradleBuild({ projectRoot: root, timeoutMs: 300 });
    assert.ok(Date.now() - started < 4000, 'the build was not stopped promptly');
    assert.equal(result.success, false);
    assert.equal(result.timedOut, true);
    assert.equal(result.exitCode, undefined);
    assert.match(result.summary, /^BUILD TIMED OUT after 0\.3s/);
    assert.ok(!result.summary.includes('should never print'));
});

test('stops the build when the signal aborts', { skip: notPosix }, async () => {
    const root = fakeProject('sleep 30');
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    const result = await runGradleBuild({ projectRoot: root, signal: controller.signal });
    assert.ok(Date.now() - started < 4000, 'the build was not stopped promptly');
    assert.equal(result.aborted, true);
    assert.equal(result.success, false);
    assert.match(result.summary, /^BUILD CANCELLED/);

    const before = await runGradleBuild({ projectRoot: root, signal: controller.signal });
    assert.equal(before.aborted, true);
    assert.match(before.summary, /^BUILD CANCELLED before it started/);
});

test('explains a missing Gradle wrapper instead of throwing', async () => {
    const result = await runGradleBuild({ projectRoot: makeTempDir() });
    assert.equal(result.success, false);
    assert.equal(result.exitCode, undefined);
    assert.match(result.summary, /^BUILD NOT RUN: there is no Gradle wrapper/);
});

test('keeps the summary short for a very noisy build', { skip: notPosix }, async () => {
    const root = fakeProject('i=0\nwhile [ $i -lt 3000 ]; do echo "/x/Robot.java:$i: error: something is wrong on this line of the robot program"; i=$((i+1)); done\nexit 1');
    const result = await runGradleBuild({ projectRoot: root, maxChars: 1500 });
    assert.equal(result.exitCode, 1);
    assert.ok(result.summary.length <= 1500);
    assert.match(result.summary, /3000 compiler errors:/);
});

// Opt-in: a real Gradle build takes about a minute and a lot of memory.
//   LOCKER_TEST_GRADLE=1 LOCKER_TEST_GRADLE_ARGS="--offline --no-daemon -Dorg.gradle.jvmargs=-Xmx1g" node --test ...
test('real build of the robot-2027 fixture succeeds', { timeout: 10 * 60 * 1000 }, async t => {
    const real = await realInstall();
    if (process.env.LOCKER_TEST_GRADLE !== '1' || !real || !real.jdkPath) {
        t.skip('set LOCKER_TEST_GRADLE=1 (needs WPILib 2027_alpha7) to run a real Gradle build');
        return;
    }
    const extraArgs = (process.env.LOCKER_TEST_GRADLE_ARGS ?? '').split(/\s+/).filter(Boolean);
    const result = await runGradleBuild({ projectRoot: fixturePath(), javaHome: real.jdkPath, extraArgs });
    t.diagnostic(result.summary);
    assert.equal(result.success, true, result.summary);
    assert.match(result.summary, /^BUILD SUCCESSFUL in \d/);
});
