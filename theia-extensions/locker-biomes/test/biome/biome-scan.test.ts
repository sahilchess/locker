// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { SCAN_DEFAULTS, SCAN_SKIPPED_DIRECTORIES, scanWorkspace } from '../../src/node/biome-scan.js';
import { makeTempDir, removeTempDirs, tryLink, writeFiles } from './helpers.js';

after(removeTempDirs);

const EMPTY = { paths: [], truncated: false };

/** A folder five levels deep with one file at each level. */
function nestedTree(): string {
    const root = makeTempDir();
    writeFiles(root, { 'top.txt': '', 'a/one.txt': '', 'a/b/two.txt': '', 'a/b/c/three.txt': '', 'a/b/c/d/four.txt': '' });
    return root;
}

const LEVELS = [
    ['a', 'top.txt'],
    ['a/b', 'a/one.txt'],
    ['a/b/c', 'a/b/two.txt'],
    ['a/b/c/d', 'a/b/c/three.txt'],
    ['a/b/c/d/four.txt']
];

test('lists files and folders level by level, sorted by name inside each folder', async () => {
    const root = makeTempDir();
    writeFiles(root, {
        'README.md': '',
        'Zebra.txt': '',
        'src/main.ts': '',
        'src/util/text.ts': '',
        'src/util/deep/too-deep.ts': '',
        'docs/guide.md': '',
        'docs/my notes ünï.md': '',
        '.wpilib/wpilib_preferences.json': '{}'
    });
    fs.mkdirSync(path.join(root, 'empty'));
    const result = await scanWorkspace(root);
    assert.deepEqual(result, {
        paths: [
            '.wpilib', 'README.md', 'Zebra.txt', 'docs', 'empty', 'src',
            '.wpilib/wpilib_preferences.json', 'docs/guide.md', 'docs/my notes ünï.md', 'src/main.ts', 'src/util',
            'src/util/deep', 'src/util/text.ts'
        ],
        truncated: false
    });
    for (const relative of result.paths) {
        assert.doesNotMatch(relative, /^\/|\/$|\\|^$/, relative);
        assert.ok(fs.existsSync(path.join(root, ...relative.split('/'))), relative);
    }
});

test('maxDepth counts levels: 1 is what is directly in the folder, and the default is 3', async () => {
    const root = nestedTree();
    for (let maxDepth = 0; maxDepth <= LEVELS.length; maxDepth++) {
        assert.deepEqual(await scanWorkspace(root, { maxDepth }), { paths: LEVELS.slice(0, maxDepth).flat(), truncated: false }, `maxDepth ${maxDepth}`);
    }
    assert.deepEqual(await scanWorkspace(root, { maxDepth: 99 }), { paths: LEVELS.flat(), truncated: false });
    assert.equal(SCAN_DEFAULTS.maxDepth, 3);
    assert.deepEqual(await scanWorkspace(root), { paths: LEVELS.slice(0, 3).flat(), truncated: false });
    assert.deepEqual(await scanWorkspace(root, {}), { paths: LEVELS.slice(0, 3).flat(), truncated: false });
});

test('odd limits are tidied up instead of trusted', async () => {
    const root = nestedTree();
    assert.deepEqual((await scanWorkspace(root, { maxDepth: 2.9 })).paths, LEVELS.slice(0, 2).flat());
    assert.deepEqual(await scanWorkspace(root, { maxDepth: -5 }), EMPTY);
    assert.deepEqual((await scanWorkspace(root, { maxDepth: Number.NaN })).paths, LEVELS.slice(0, 3).flat());
    assert.deepEqual((await scanWorkspace(root, { maxDepth: Number.POSITIVE_INFINITY, maxEntries: Number.POSITIVE_INFINITY })).paths, LEVELS.flat());
    assert.deepEqual((await scanWorkspace(root, { maxDepth: '2' as unknown as number })).paths, LEVELS.slice(0, 3).flat());
    // 3.7 is 3: the two entries of the top level and one of the two below, whichever the file system hands out first.
    const three = await scanWorkspace(root, { maxEntries: 3.7 });
    assert.equal(three.truncated, true);
    assert.equal(three.paths.length, 3);
    assert.deepEqual(three.paths.slice(0, 2), ['a', 'top.txt']);
    assert.ok(['a/b', 'a/one.txt'].includes(three.paths[2]), three.paths[2]);
    assert.deepEqual(await scanWorkspace(root, { maxEntries: -1 }), { paths: [], truncated: true });
    assert.deepEqual((await scanWorkspace(root, { maxEntries: Number.NaN })).paths, LEVELS.slice(0, 3).flat());
});

test('maxEntries stops the scan and says so', async () => {
    const root = makeTempDir();
    const files: Record<string, string> = {};
    for (let index = 0; index < 10; index++) {
        files[`f${index}.txt`] = '';
    }
    for (let index = 0; index < 5; index++) {
        files[`sub/g${index}.txt`] = '';
    }
    writeFiles(root, files);
    const top = [...Array.from({ length: 10 }, (_, index) => `f${index}.txt`), 'sub'];
    const below = Array.from({ length: 5 }, (_, index) => `sub/g${index}.txt`);

    // Room for everything: not cut short, even when the room is exactly enough.
    assert.deepEqual(await scanWorkspace(root, { maxEntries: 16 }), { paths: [...top, ...below], truncated: false });
    assert.deepEqual(await scanWorkspace(root, { maxEntries: 17 }), { paths: [...top, ...below], truncated: false });

    // One short: everything from the top level is there, and it is something deeper that is missing.
    const oneShort = await scanWorkspace(root, { maxEntries: 15 });
    assert.equal(oneShort.truncated, true);
    assert.equal(oneShort.paths.length, 15);
    assert.deepEqual(oneShort.paths.slice(0, 11), top);
    assert.ok(oneShort.paths.slice(11).every(relative => below.includes(relative)));

    // Exactly the top level fits: the sub-folder is known to hold more, so the scan was cut short.
    assert.deepEqual(await scanWorkspace(root, { maxEntries: 11 }), { paths: top, truncated: true });

    const four = await scanWorkspace(root, { maxEntries: 4 });
    assert.equal(four.truncated, true);
    assert.equal(four.paths.length, 4);
    assert.equal(new Set(four.paths).size, 4);
    assert.ok(four.paths.every(relative => top.includes(relative)));
    assert.deepEqual(four.paths, [...four.paths].sort());

    assert.deepEqual(await scanWorkspace(root, { maxEntries: 0 }), { paths: [], truncated: true });
    // Nothing was left out of an empty folder.
    assert.deepEqual(await scanWorkspace(makeTempDir(), { maxEntries: 0 }), EMPTY);
});

test('the default cap is 4000 entries', async () => {
    assert.equal(SCAN_DEFAULTS.maxEntries, 4000);
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, 'many'));
    for (let index = 0; index < 4010; index++) {
        fs.writeFileSync(path.join(root, 'many', `file-${index}.txt`), '');
    }
    fs.writeFileSync(path.join(root, 'project.godot'), '');
    const result = await scanWorkspace(root);
    assert.equal(result.truncated, true);
    assert.equal(result.paths.length, 4000);
    // The shallow entries are the ones that are kept.
    assert.deepEqual(result.paths.slice(0, 2), ['many', 'project.godot']);
    assert.equal(new Set(result.paths).size, 4000);

    const all = await scanWorkspace(root, { maxEntries: 5000 });
    assert.equal(all.truncated, false);
    assert.equal(all.paths.length, 4012);
});

test('dependency, cache and build folders are neither listed nor entered', async () => {
    assert.deepEqual([...SCAN_SKIPPED_DIRECTORIES].sort(),
        ['.git', '.godot', '.gradle', '.venv', '__pycache__', 'bin', 'build', 'dist', 'node_modules', 'out', 'target', 'venv']);
    const root = makeTempDir();
    const files: Record<string, string> = {
        'keep.txt': '',
        'pkg/keep.txt': '',
        // Other dot-folders are not skipped: this is where the FRC marker lives.
        '.wpilib/wpilib_preferences.json': '{}',
        '.vscode/settings.json': '{}',
        '.github/workflows/ci.yml': '',
        // A file is never skipped, whatever it is called.
        'files/build': 'a file, not a folder',
        'files/target': '',
        // Only the exact name counts.
        'builds/keep.txt': '',
        'other/Build/keep.txt': ''
    };
    for (const name of SCAN_SKIPPED_DIRECTORIES) {
        files[`${name}/project.godot`] = '';
        files[`pkg/${name}/project.godot`] = '';
    }
    writeFiles(root, files);
    assert.deepEqual(await scanWorkspace(root), {
        paths: [
            '.github', '.vscode', '.wpilib', 'builds', 'files', 'keep.txt', 'other', 'pkg',
            '.github/workflows', '.vscode/settings.json', '.wpilib/wpilib_preferences.json', 'builds/keep.txt',
            'files/build', 'files/target', 'other/Build', 'pkg/keep.txt',
            '.github/workflows/ci.yml', 'other/Build/keep.txt'
        ],
        truncated: false
    });
    // What is skipped does not use up the limit and is not what "truncated" is about.
    assert.deepEqual(await scanWorkspace(root, { maxDepth: 1, maxEntries: 8 }), {
        paths: ['.github', '.vscode', '.wpilib', 'builds', 'files', 'keep.txt', 'other', 'pkg'], truncated: false
    });
});

test('links are listed but never followed, so a loop cannot trap the scan', async t => {
    const root = makeTempDir();
    const outside = makeTempDir();
    writeFiles(root, { 'real/file.txt': '', 'target.txt': 'x' });
    writeFiles(outside, { 'project.godot': '', 'deeper/project.godot': '' });
    if (!tryLink(root, path.join(root, 'real', 'loop'))) {
        t.skip('this system does not allow making links');
        return;
    }
    assert.ok(tryLink('..', path.join(root, 'real', 'parent')));
    assert.ok(tryLink(path.join(root, 'target.txt'), path.join(root, 'file-link')));
    assert.ok(tryLink(outside, path.join(root, 'outside')));
    assert.ok(tryLink(path.join(root, 'nowhere'), path.join(root, 'dangling')));
    // The loop is real: following it goes round and round.
    assert.ok(fs.existsSync(path.join(root, 'real', 'loop', 'real', 'loop', 'real', 'file.txt')));

    assert.deepEqual(await scanWorkspace(root, { maxDepth: 50 }), {
        paths: ['dangling', 'file-link', 'outside', 'real', 'target.txt', 'real/file.txt', 'real/loop', 'real/parent'],
        truncated: false
    });
});

test('a folder that is missing or is not a folder counts as empty', async () => {
    const root = makeTempDir();
    writeFiles(root, { 'file.txt': 'x' });
    assert.deepEqual(await scanWorkspace(path.join(root, 'does-not-exist')), EMPTY);
    assert.deepEqual(await scanWorkspace(path.join(root, 'file.txt')), EMPTY);
    assert.deepEqual(await scanWorkspace(path.join(root, 'file.txt', 'below-a-file')), EMPTY);
    // An empty path is not the current folder.
    assert.deepEqual(await scanWorkspace(''), EMPTY);
    assert.deepEqual(await scanWorkspace(undefined as unknown as string), EMPTY);
    assert.deepEqual(await scanWorkspace(makeTempDir()), EMPTY);
});

test('a folder that cannot be read is listed and treated as empty', async t => {
    if (process.platform === 'win32' || process.getuid?.() === 0) {
        t.skip('needs a system and a user for which chmod 000 makes a folder unreadable');
        return;
    }
    const root = makeTempDir();
    writeFiles(root, { 'open/a.txt': '', 'locked/hidden.txt': '', 'locked/sub/project.godot': '', 'z.txt': '' });
    const locked = path.join(root, 'locked');
    fs.chmodSync(locked, 0o000);
    try {
        assert.throws(() => fs.readdirSync(locked));
        assert.deepEqual(await scanWorkspace(root), { paths: ['locked', 'open', 'z.txt', 'open/a.txt'], truncated: false });
        // The same when it is the folder that was asked for.
        assert.deepEqual(await scanWorkspace(locked), EMPTY);
    } finally {
        fs.chmodSync(locked, 0o700);
    }
});

test('an aborted signal makes the scan reject with the reason', async () => {
    const root = nestedTree();
    await assert.rejects(scanWorkspace(root, { signal: AbortSignal.abort() }), { name: 'AbortError' });
    await assert.rejects(scanWorkspace(root, { signal: AbortSignal.abort(new Error('the folder was closed')) }), /the folder was closed/);
    // Aborted before the start, it rejects even when there would be nothing to read.
    await assert.rejects(scanWorkspace(root, { maxDepth: 0, signal: AbortSignal.abort() }), { name: 'AbortError' });
    await assert.rejects(scanWorkspace('', { signal: AbortSignal.abort() }), { name: 'AbortError' });

    // Aborted while the scan is under way: it started, and is waiting for the first folder to open.
    const controller = new AbortController();
    const pending = scanWorkspace(root, { signal: controller.signal, maxDepth: 99 });
    controller.abort();
    await assert.rejects(pending, { name: 'AbortError' });

    // The same in an empty folder, where there is no entry to notice the abort at.
    const second = new AbortController();
    const pendingEmpty = scanWorkspace(makeTempDir(), { signal: second.signal });
    second.abort();
    await assert.rejects(pendingEmpty, { name: 'AbortError' });

    // A signal that is never aborted changes nothing.
    assert.deepEqual(await scanWorkspace(root, { signal: new AbortController().signal }), { paths: LEVELS.slice(0, 3).flat(), truncated: false });
});
