// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ParseResult } from '../../src/common/biome-validate.js';

/**
 * The compiled tests may live outside the repo, so the repo is found from LOCKER_REPO_ROOT or by walking up
 * from the current directory. Run the tests from anywhere inside the repo.
 */
export function repoRoot(): string {
    const marker = path.join('biomes', 'general', 'manifest.json');
    let dir = path.resolve(process.env.LOCKER_REPO_ROOT ?? process.cwd());
    for (;;) {
        if (fs.existsSync(path.join(dir, marker))) {
            return dir;
        }
        const parent = path.dirname(dir);
        if (parent === dir) {
            throw new Error('Cannot find the repo: run the tests from inside it or set LOCKER_REPO_ROOT.');
        }
        dir = parent;
    }
}

/** The biomes that ship with Locker. */
export function shippedBiomesDir(): string {
    return path.join(repoRoot(), 'biomes');
}

export function fixtureDir(name: 'robot-2027' | 'godot-4.7'): string {
    return path.join(repoRoot(), 'test', 'fixtures', name);
}

const tempDirs: string[] = [];

export function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locker-biome-test-'));
    tempDirs.push(dir);
    return dir;
}

export function removeTempDirs(): void {
    for (const dir of tempDirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/** Writes files given as `relative/path -> content` under `root`, creating folders as needed. */
export function writeFiles(root: string, files: Record<string, string | Uint8Array>): void {
    for (const [name, content] of Object.entries(files)) {
        const full = path.join(root, ...name.split('/'));
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    }
}

/** Makes a link, or returns false where the system does not allow it (Windows without developer mode). */
export function tryLink(target: string, link: string): boolean {
    try {
        fs.symlinkSync(target, link);
        return true;
    } catch {
        return false;
    }
}

const FULL_MANIFEST = {
    id: 'demo',
    name: 'Demo',
    tagline: 'A biome for the tests',
    icon: 'codicon-beaker',
    color: '#336699',
    defaultTheme: 'paper',
    detect: ['demo.cfg', '*/demo.cfg'],
    extensions: ['acme.demo-tools'],
    agent: { prompt: 'agent.md', tools: ['demo_info', 'demo_build'], starterPrompts: ['Explain this project'] },
    actions: [
        { id: 'build', label: 'Build', icon: 'codicon-tools', command: 'make build', windowsCommand: 'make.exe build', useWpilibJdk: false, confirm: 'Build now?' },
        { id: 'play', label: 'Play', godot: 'run' }
    ]
};

/** What `parseBiomeManifest` returns for `fullManifest()`: the same, plus the `kind` of each action. */
export const FULL_MANIFEST_PARSED = {
    ...FULL_MANIFEST,
    actions: [{ kind: 'shell', ...FULL_MANIFEST.actions[0] }, { kind: 'godot', ...FULL_MANIFEST.actions[1] }]
};

/** A fresh manifest that sets every field, as it would be written in a file, with some fields replaced. */
export function fullManifest(replace: Record<string, unknown> = {}): Record<string, unknown> {
    return { ...structuredClone(FULL_MANIFEST), ...replace };
}

/** The smallest manifest that is valid. */
export function minimalManifest(replace: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: 'mini', name: 'Mini', color: '#abc', ...replace };
}

export function expectOk<T>(result: ParseResult<T>): { value: T, warnings: string[] } {
    if (!result.ok) {
        assert.fail(`expected a valid value, got errors: ${result.errors.join(' | ')}`);
    }
    return result;
}

export function expectErrors<T>(result: ParseResult<T>): string[] {
    if (result.ok) {
        assert.fail(`expected errors, got ${JSON.stringify(result.value)} with warnings: ${result.warnings.join(' | ')}`);
    }
    assert.ok(result.errors.length > 0);
    return result.errors;
}

/** Fails unless the text is one printable line: what a message has to be before it is shown to a user. */
export function assertPrintable(message: string): void {
    assert.doesNotMatch(message, /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/, JSON.stringify(message));
    assert.ok(message.length <= 500, `message is ${message.length} characters long`);
}
