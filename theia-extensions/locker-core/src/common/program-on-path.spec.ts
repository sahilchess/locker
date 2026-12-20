/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findProgramOnPath, ProgramSearch } from './program-on-path.js';

/** A search over a made-up disk. `asked` collects every path that was looked at, in order. */
function search(platform: string, env: Record<string, string | undefined>, files: string[], asked: string[] = []): ProgramSearch {
    return {
        platform,
        env,
        isExecutableFile: path => {
            asked.push(path);
            return files.includes(path);
        }
    };
}

test('finds a program in a folder of PATH', async () => {
    const found = await findProgramOnPath('claude', search('linux', { PATH: '/usr/bin:/home/sam/.local/bin' }, ['/home/sam/.local/bin/claude']));
    assert.equal(found, '/home/sam/.local/bin/claude');
});

test('the first folder that has it wins, and the search stops there', async () => {
    const asked: string[] = [];
    const files = ['/opt/b/claude', '/opt/c/claude'];
    assert.equal(await findProgramOnPath('claude', search('darwin', { PATH: '/opt/a:/opt/b:/opt/c' }, files, asked)), '/opt/b/claude');
    assert.deepEqual(asked, ['/opt/a/claude', '/opt/b/claude']);
});

test('answers undefined when no folder has it, or when there is no PATH', async () => {
    assert.equal(await findProgramOnPath('claude', search('linux', { PATH: '/usr/bin:/bin' }, ['/usr/bin/node'])), undefined);
    assert.equal(await findProgramOnPath('claude', search('linux', {}, ['/usr/bin/claude'])), undefined);
    assert.equal(await findProgramOnPath('claude', search('linux', { PATH: '' }, ['/usr/bin/claude'])), undefined);
    assert.equal(await findProgramOnPath('claude', search('linux', { PATH: undefined }, ['/usr/bin/claude'])), undefined);
});

test('empty and relative entries of PATH are not searched', async () => {
    const asked: string[] = [];
    const files = ['claude', './claude', '/claude', 'bin/claude', '/usr/bin/claude'];
    assert.equal(await findProgramOnPath('claude', search('linux', { PATH: ':.:bin::/usr/bin' }, files, asked)), '/usr/bin/claude');
    assert.deepEqual(asked, ['/usr/bin/claude']);
});

test('a folder written with a slash at its end, and the root folder, give a clean path', async () => {
    assert.equal(await findProgramOnPath('claude', search('linux', { PATH: '/usr/local/bin/' }, ['/usr/local/bin/claude'])), '/usr/local/bin/claude');
    assert.equal(await findProgramOnPath('claude', search('linux', { PATH: '/' }, ['/claude'])), '/claude');
});

test('only a plain name is looked up, never a path', async () => {
    const asked: string[] = [];
    const disk = search('linux', { PATH: '/usr/bin' }, ['/usr/bin/claude', '/usr/claude'], asked);
    for (const name of ['', '.', '..', '../claude', 'bin/claude', '/usr/bin/claude', '..\\claude']) {
        assert.equal(await findProgramOnPath(name, disk), undefined, name);
    }
    assert.deepEqual(asked, []);
});

test('a file that cannot be run does not count', async () => {
    const disk: ProgramSearch = { platform: 'linux', env: { PATH: '/a:/b' }, isExecutableFile: path => path === '/b/claude' };
    assert.equal(await findProgramOnPath('claude', disk), '/b/claude');
});

test('the check for a file may be asynchronous', async () => {
    const disk: ProgramSearch = { platform: 'linux', env: { PATH: '/a:/b' }, isExecutableFile: async path => path === '/b/claude' };
    assert.equal(await findProgramOnPath('claude', disk), '/b/claude');
});

test('on other systems PATH is spelled exactly like that, and PATHEXT means nothing', async () => {
    assert.equal(await findProgramOnPath('claude', search('linux', { Path: '/usr/bin' }, ['/usr/bin/claude'])), undefined);
    const asked: string[] = [];
    await findProgramOnPath('claude', search('linux', { PATH: '/usr/bin', PATHEXT: '.EXE' }, [], asked));
    assert.deepEqual(asked, ['/usr/bin/claude']);
});

test('Windows: the endings of PATHEXT are tried in order, in each folder in turn', async () => {
    const asked: string[] = [];
    const env = { Path: 'C:\\Windows;C:\\Users\\sam\\AppData\\Roaming\\npm', PATHEXT: '.COM;.EXE;.CMD' };
    const found = await findProgramOnPath('claude', search('win32', env, ['C:\\Users\\sam\\AppData\\Roaming\\npm\\claude.cmd'], asked));
    assert.equal(found, 'C:\\Users\\sam\\AppData\\Roaming\\npm\\claude.cmd');
    assert.deepEqual(asked, [
        'C:\\Windows\\claude.com', 'C:\\Windows\\claude.exe', 'C:\\Windows\\claude.cmd',
        'C:\\Users\\sam\\AppData\\Roaming\\npm\\claude.com', 'C:\\Users\\sam\\AppData\\Roaming\\npm\\claude.exe', 'C:\\Users\\sam\\AppData\\Roaming\\npm\\claude.cmd'
    ]);
});

test('Windows: a file without one of the endings is not a program', async () => {
    // npm also puts a shell script called just "claude" next to claude.cmd. Windows cannot start that one.
    assert.equal(await findProgramOnPath('claude', search('win32', { PATH: 'C:\\npm', PATHEXT: '.EXE;.CMD' }, ['C:\\npm\\claude'])), undefined);
});

test('Windows: without PATHEXT the usual endings are used', async () => {
    assert.equal(await findProgramOnPath('claude', search('win32', { PATH: 'C:\\bin' }, ['C:\\bin\\claude.exe'])), 'C:\\bin\\claude.exe');
    assert.equal(await findProgramOnPath('claude', search('win32', { PATH: 'C:\\bin', PATHEXT: ' ; ' }, ['C:\\bin\\claude.cmd'])), 'C:\\bin\\claude.cmd');
    assert.equal(await findProgramOnPath('claude', search('win32', { PATH: 'C:\\bin' }, ['C:\\bin\\claude.ps1'])), undefined);
});

test('Windows: a name that already has an ending is tried as it is first', async () => {
    const asked: string[] = [];
    const found = await findProgramOnPath('claude.EXE', search('win32', { PATH: 'C:\\bin', PATHEXT: '.EXE' }, ['C:\\bin\\claude.EXE'], asked));
    assert.equal(found, 'C:\\bin\\claude.EXE');
    assert.deepEqual(asked, ['C:\\bin\\claude.EXE']);
});

test('Windows: quoted folders, folders ending in a backslash and network folders are read', async () => {
    const env = { PATH: '"C:\\Program Files\\Claude";D:\\tools\\;\\\\server\\share\\bin' };
    assert.equal(await findProgramOnPath('claude', search('win32', env, ['C:\\Program Files\\Claude\\claude.exe'])), 'C:\\Program Files\\Claude\\claude.exe');
    assert.equal(await findProgramOnPath('claude', search('win32', env, ['D:\\tools\\claude.exe'])), 'D:\\tools\\claude.exe');
    assert.equal(await findProgramOnPath('claude', search('win32', env, ['\\\\server\\share\\bin\\claude.exe'])), '\\\\server\\share\\bin\\claude.exe');
});

test('Windows: relative folders are not searched', async () => {
    const asked: string[] = [];
    await findProgramOnPath('claude', search('win32', { PATH: '.;bin;;C:tools', PATHEXT: '.EXE' }, [], asked));
    assert.deepEqual(asked, []);
});
