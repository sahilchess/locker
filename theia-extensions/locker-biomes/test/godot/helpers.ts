// SPDX-License-Identifier: MIT

import { existsSync, promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findGodotExecutable } from '../../src/node/godot/index.js';

const FIXTURE = path.join('test', 'fixtures', 'godot-4.7');

/** The compiled tests live outside the repo, so the fixture is found from the working directory. */
function findRepoRoot(): string {
    for (const start of [process.cwd(), import.meta.dirname]) {
        let dir = start;
        for (;;) {
            if (existsSync(path.join(dir, FIXTURE, 'project.godot'))) {
                return dir;
            }
            const parent = path.dirname(dir);
            if (parent === dir) {
                break;
            }
            dir = parent;
        }
    }
    throw new Error(`Cannot find ${FIXTURE}: run the tests from the repository root.`);
}

export const repoRoot = findRepoRoot();
export const fixtureDir = path.join(repoRoot, FIXTURE);

export function readAsset(name: string): Promise<string> {
    return fs.readFile(path.join(repoRoot, 'theia-extensions', 'locker-biomes', 'test', 'godot', 'assets', name), 'utf8');
}

/** Undefined when this machine has no Godot; tests that need one then skip. */
export const godot = process.env.LOCKER_SKIP_GODOT_TESTS
    ? undefined
    : await findGodotExecutable({ configuredPath: process.env.LOCKER_GODOT_PATH });
export const needsGodot: string | false = godot ? false : 'no Godot executable found (or LOCKER_SKIP_GODOT_TESTS is set)';

/** Kept between test runs so the class reference is exported only once per Godot version. */
export const docsCacheDir = process.env.LOCKER_GODOT_DOCS_CACHE ?? path.join(os.tmpdir(), 'locker-godot-docs-test');

const created: string[] = [];

export async function tempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'locker-godot-test-'));
    created.push(dir);
    return dir;
}

/** A private copy of the fixture, without any `.godot` cache an editor may have left in it. */
export async function copyFixture(): Promise<string> {
    const dir = await tempDir();
    await fs.cp(fixtureDir, dir, { recursive: true, filter: source => path.basename(source) !== '.godot' });
    return dir;
}

export async function removeTempDirs(): Promise<void> {
    await Promise.all(created.splice(0).map(dir => fs.rm(dir, { recursive: true, force: true })));
}

/**
 * A made-up variable that stands in for an AI provider key in the tests of `ctx.env`. A test puts it in
 * `process.env` (the IDE's environment) and checks which child processes can see it.
 */
export const SECRET_MARKER = 'LOCKER_TEST_FAKE_SECRET';

/** Puts the marker in this process's environment and returns the function that takes it out again. */
export function plantSecretMarker(): () => void {
    process.env[SECRET_MARKER] = 'made-up-value';
    return () => {
        delete process.env[SECRET_MARKER];
    };
}

/** This process's environment without the marker: what the IDE hands to a tool call as `ctx.env`. */
export function envWithoutMarker(): NodeJS.ProcessEnv {
    const env = { ...process.env };
    delete env[SECRET_MARKER];
    return env;
}

export interface RecordingProgram {
    command: string;
    /** One entry per start since the last call: `set|<arguments>` if the process could see the marker, `|<arguments>` if not. */
    calls(): Promise<string[]>;
}

/**
 * A shell script (POSIX only) in a folder of its own that notes every start, and whether it could see
 * the marker, before it runs `body`. Only shell builtins are used, so it also works with an empty PATH.
 */
export async function recordingProgram(name: string, body = ''): Promise<RecordingProgram> {
    const dir = await tempDir();
    const command = path.join(dir, name);
    const log = path.join(dir, 'calls.log');
    await fs.writeFile(command, `#!/bin/sh\necho "\${${SECRET_MARKER}:+set}|$*" >> "${log}"\n${body}\n`, { mode: 0o755 });
    return {
        command,
        calls: async () => {
            const text = await fs.readFile(log, 'utf8').catch(() => '');
            await fs.rm(log, { force: true });
            return text.split('\n').filter(Boolean);
        }
    };
}

const FAKE_CLASS_XML = '<class name="FakeNode" inherits="Object"><methods><method name="hop"><return type="bool" /></method></methods></class>';

/** Stands in for Godot 4.3: answers `--version`, writes one class for `--doctool <folder>`, and exits cleanly for anything else. */
export function recordingGodot(name = 'godot'): Promise<RecordingProgram> {
    return recordingProgram(name, [
        'for last; do :; done',
        'case " $* " in',
        '    *" --version "*) echo "4.3.stable.fake.0" ;;',
        `    *" --doctool "*) echo '${FAKE_CLASS_XML}' > "$last/FakeNode.xml" ;;`,
        'esac'
    ].join('\n'));
}
