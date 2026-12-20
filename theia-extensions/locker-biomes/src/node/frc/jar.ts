// SPDX-License-Identifier: MIT

import { execFile } from 'node:child_process';

/**
 * Jar (zip) reading by shelling out to `unzip`, to stay free of npm dependencies.
 * Known limit: Windows has no `unzip` by default, so these calls fail there with UnzipMissingError.
 */

export interface JarEntry {
    name: string;
    /** Uncompressed size in bytes. */
    size: number;
}

export class UnzipMissingError extends Error {
    constructor() {
        super('The "unzip" program was not found on PATH. It is needed to read WPILib sources jars (install it, e.g. "sudo apt install unzip").');
        this.name = 'UnzipMissingError';
    }
}

const MAX_OUTPUT_BYTES = 512 * 1024 * 1024;

/** `env` is the environment `unzip` runs with (and the PATH it is looked up on). Default: `process.env`. */
function runUnzip(args: string[], signal?: AbortSignal, env?: NodeJS.ProcessEnv): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        execFile('unzip', args, { encoding: 'buffer', maxBuffer: MAX_OUTPUT_BYTES, signal, env }, (error, stdout, stderr) => {
            if (!error) {
                resolve(stdout);
                return;
            }
            const failure = error as NodeJS.ErrnoException;
            if (failure.code === 'ENOENT') {
                reject(new UnzipMissingError());
            } else if (failure.name === 'AbortError') {
                reject(error);
            } else {
                reject(new Error(`unzip ${args.join(' ')} failed: ${stderr.toString('utf8').trim() || failure.message}`));
            }
        });
    });
}

// `unzip -l` rows look like "     5521  1980-02-01 00:00   org/wpilib/math/controller/PIDController.java".
const LIST_ROW = /^\s*(\d+)\s+\S+\s+\d{1,2}:\d{2}\s{3}(.+)$/;

/** Lists the files (not folders) in a jar, in archive order. */
export async function listJarEntries(jarPath: string, signal?: AbortSignal, env?: NodeJS.ProcessEnv): Promise<JarEntry[]> {
    const output = (await runUnzip(['-l', jarPath], signal, env)).toString('utf8');
    const entries: JarEntry[] = [];
    for (const line of output.split(/\r?\n/)) {
        const row = LIST_ROW.exec(line);
        if (row && !row[2].endsWith('/')) {
            entries.push({ name: row[2], size: Number(row[1]) });
        }
    }
    return entries;
}

// unzip treats these as wildcards in entry names; a backslash makes them literal.
function escapeEntryName(name: string): string {
    return name.replace(/[\\*?[\]]/g, '\\$&');
}

export async function readJarEntry(jarPath: string, entryName: string, signal?: AbortSignal, env?: NodeJS.ProcessEnv): Promise<string> {
    return (await runUnzip(['-p', jarPath, escapeEntryName(entryName)], signal, env)).toString('utf8');
}

/**
 * Reads many entries with a single `unzip` call. `unzip -p` writes the files back to back in archive
 * order, so `entries` must be in archive order (as `listJarEntries` returns them) and the output is cut
 * up by the listed sizes. Returns undefined if the sizes do not add up, so the caller can read one by one.
 */
export async function readJarEntries(
    jarPath: string, entries: JarEntry[], pattern: string, signal?: AbortSignal, env?: NodeJS.ProcessEnv
): Promise<Map<string, string> | undefined> {
    const output = await runUnzip(['-p', jarPath, pattern], signal, env);
    const total = entries.reduce((sum, entry) => sum + entry.size, 0);
    if (total !== output.length) {
        return undefined;
    }
    const contents = new Map<string, string>();
    let offset = 0;
    for (const entry of entries) {
        contents.set(entry.name, output.toString('utf8', offset, offset + entry.size));
        offset += entry.size;
    }
    return contents;
}
