// SPDX-License-Identifier: MIT

import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { findWpilibInstall, WpilibInstall } from '../../src/node/frc/index.js';

/**
 * The compiled tests may live outside the repo, so the repo is found from LOCKER_REPO_ROOT or by walking up
 * from the current directory. Run the tests from anywhere inside the repo.
 */
export function repoRoot(): string {
    const marker = path.join('test', 'fixtures', 'robot-2027', 'build.gradle');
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

export function fixturePath(): string {
    return path.join(repoRoot(), 'test', 'fixtures', 'robot-2027');
}

export function readAsset(name: string): string {
    return fs.readFileSync(path.join(repoRoot(), 'theia-extensions', 'locker-biomes', 'test', 'frc', 'assets', name), 'utf8');
}

/** Joins source lines into a file body that ends with a newline. */
export function lines(...parts: string[]): string {
    return `${parts.join('\n')}\n`;
}

const tempDirs: string[] = [];

export function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'locker-frc-test-'));
    tempDirs.push(dir);
    return dir;
}

export function removeTempDirs(): void {
    for (const dir of tempDirs.splice(0)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

/** Writes files given as `relative/path -> content` under `root`. */
export function writeFiles(root: string, files: Record<string, string>): void {
    for (const [name, content] of Object.entries(files)) {
        const full = path.join(root, name);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, content);
    }
}

export function hasUnzip(): boolean {
    return !spawnSync('unzip', ['-v']).error;
}

/**
 * A made-up variable that stands in for an AI provider key in the tests of `ctx.env`. A test puts it in
 * `process.env` (the IDE's environment) and checks which child processes can see it.
 */
export const SECRET_MARKER = 'LOCKER_TEST_FAKE_SECRET';

/** Shell text that expands to `set` when the child process can see the marker and to nothing when it cannot. */
export const MARKER_STATE = `\${${SECRET_MARKER}:+set}`;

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

/** The real WPILib install the fixture targets, or undefined on machines without it. */
export async function realInstall(): Promise<WpilibInstall | undefined> {
    const match = await findWpilibInstall('2027_alpha7');
    return match && !match.isFallback && match.install.mavenPath ? match.install : undefined;
}

/** Builds an uncompressed zip, which is all a sources jar needs to be for `unzip`. */
export function writeJar(jarPath: string, files: Record<string, string>): void {
    const locals: Buffer[] = [];
    const centrals: Buffer[] = [];
    let offset = 0;
    let centralSize = 0;
    const names = Object.keys(files);
    for (const name of names) {
        const nameBytes = Buffer.from(name, 'utf8');
        const data = Buffer.from(files[name], 'utf8');
        const crc = zlib.crc32(data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x21, 12); // 1980-01-01
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(data.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(nameBytes.length, 26);
        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0x21, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(data.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(nameBytes.length, 28);
        central.writeUInt32LE(offset, 42);
        locals.push(local, nameBytes, data);
        centrals.push(central, nameBytes);
        offset += local.length + nameBytes.length + data.length;
        centralSize += central.length + nameBytes.length;
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(names.length, 8);
    end.writeUInt16LE(names.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    fs.mkdirSync(path.dirname(jarPath), { recursive: true });
    fs.writeFileSync(jarPath, Buffer.concat([...locals, ...centrals, end]));
}

export const PREFERENCES_2027 = JSON.stringify({ enableCppIntellisense: false, currentLanguage: 'java', projectYear: '2027_alpha7', teamNumber: 9999 }, undefined, 4);

export function vendordepJson(fields: Record<string, unknown>): string {
    return JSON.stringify({ version: '1.0.0', mavenUrls: [], jsonUrl: '', javaDependencies: [], jniDependencies: [], cppDependencies: [], ...fields }, undefined, 2);
}
