// SPDX-License-Identifier: MIT

import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { compareWpilibYears, findWpilibInstall, listWpilibInstalls, pickWpilibInstall, WpilibInstall, wpilibInstallRoots } from '../../src/node/frc/index.js';
import { makeTempDir, removeTempDirs } from './helpers.js';

after(removeTempDirs);

function fakeRoot(years: string[], extraFolders: string[] = []): string {
    const root = makeTempDir();
    for (const year of years) {
        fs.mkdirSync(path.join(root, year, 'jdk', 'bin'), { recursive: true });
        fs.mkdirSync(path.join(root, year, 'maven'), { recursive: true });
    }
    for (const folder of extraFolders) {
        fs.mkdirSync(path.join(root, folder), { recursive: true });
    }
    return root;
}

function install(year: string): WpilibInstall {
    return { year, path: `/fake/${year}` };
}

test('install roots follow the OS conventions', () => {
    assert.deepEqual(wpilibInstallRoots({ platform: 'win32', homeDir: 'C:\\Users\\kid', env: {} }), ['C:\\Users\\Public\\wpilib']);
    assert.deepEqual(wpilibInstallRoots({ platform: 'win32', homeDir: 'C:\\Users\\kid', env: { PUBLIC: 'D:\\Public' } }), ['D:\\Public\\wpilib']);
    assert.deepEqual(wpilibInstallRoots({ platform: 'linux', homeDir: '/home/kid', env: {} }), ['/home/kid/wpilib', '/home/kid/.local/share/wpilib']);
    assert.deepEqual(wpilibInstallRoots({ platform: 'linux', homeDir: '/home/kid', env: { XDG_DATA_HOME: '/data' } }), ['/home/kid/wpilib', '/data/wpilib']);
    assert.deepEqual(wpilibInstallRoots({ platform: 'darwin', homeDir: '/Users/kid', env: {} }), ['/Users/kid/wpilib', '/Users/kid/.wpilib']);
});

test('years sort oldest to newest, with pre-releases before the final release', () => {
    const years = ['2027', '2026', '2027_alpha10', '2027_beta1', '2025', '2027_alpha7'];
    assert.deepEqual(years.sort(compareWpilibYears), ['2025', '2026', '2027_alpha7', '2027_alpha10', '2027_beta1', '2027']);
});

test('lists installs newest first and ignores folders that are not installs', async () => {
    // "tools" has no year, "2030" has neither jdk nor maven.
    const root = fakeRoot(['2025', '2027_alpha7', '2026'], ['tools', '2030']);
    const installs = await listWpilibInstalls({ roots: [root, path.join(root, 'does-not-exist')] });
    assert.deepEqual(installs.map(found => found.year), ['2027_alpha7', '2026', '2025']);
    assert.equal(installs[0].path, path.join(root, '2027_alpha7'));
    assert.equal(installs[0].jdkPath, path.join(root, '2027_alpha7', 'jdk'));
    assert.equal(installs[0].mavenPath, path.join(root, '2027_alpha7', 'maven'));
});

test('an install reachable through two roots (symlink) is listed once', async t => {
    const real = fakeRoot(['2027_alpha7']);
    const links = makeTempDir();
    try {
        fs.symlinkSync(path.join(real, '2027_alpha7'), path.join(links, '2027_alpha7'), 'dir');
    } catch {
        t.skip('cannot create symlinks here');
        return;
    }
    const installs = await listWpilibInstalls({ roots: [links, real] });
    assert.equal(installs.length, 1);
    assert.equal(installs[0].path, path.join(links, '2027_alpha7'));
});

test('picks the install matching the project year', () => {
    const picked = pickWpilibInstall([install('2025'), install('2027_alpha7'), install('2026')], '2026');
    assert.deepEqual(picked, { install: install('2026'), isFallback: false });
});

test('falls back to the newest install and says so', () => {
    const installs = [install('2025'), install('2027_alpha7'), install('2026')];
    assert.deepEqual(pickWpilibInstall(installs, '2024'), { install: install('2027_alpha7'), isFallback: true });
    assert.deepEqual(pickWpilibInstall(installs), { install: install('2027_alpha7'), isFallback: true });
});

test('a missing pre-release falls back to another install of the same year before a newer year', () => {
    const installs = [install('2028_alpha1'), install('2027_alpha7'), install('2026')];
    assert.deepEqual(pickWpilibInstall(installs, '2027_alpha3'), { install: install('2027_alpha7'), isFallback: true });
});

test('no installs means no match', async () => {
    assert.equal(pickWpilibInstall([], '2026'), undefined);
    assert.equal(await findWpilibInstall('2026', { roots: [makeTempDir()] }), undefined);
});

test('findWpilibInstall reads the given roots', async () => {
    const root = fakeRoot(['2026', '2027_alpha7']);
    const exact = await findWpilibInstall('2026', { roots: [root] });
    assert.equal(exact?.install.path, path.join(root, '2026'));
    assert.equal(exact?.isFallback, false);
    const fallback = await findWpilibInstall('2031', { roots: [root] });
    assert.equal(fallback?.install.year, '2027_alpha7');
    assert.equal(fallback?.isFallback, true);
});
