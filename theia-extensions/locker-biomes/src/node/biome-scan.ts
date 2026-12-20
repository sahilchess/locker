// SPDX-License-Identifier: MIT

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface ScanOptions {
    /** How many levels to list: 1 is only what is directly in the folder, 2 adds what is in its sub-folders. Default 3. */
    maxDepth?: number;
    /** Stop once this many paths are listed. Default 4000. */
    maxEntries?: number;
    /** Aborting makes the scan reject with the signal's reason. */
    signal?: AbortSignal;
}

export interface ScanResult {
    /** Files and folders, relative to the scanned folder, with `/` between names and none at the end. Shallow ones first. */
    paths: string[];
    /** True when there was more to list than `maxEntries` allows. Things below `maxDepth` do not count. */
    truncated: boolean;
}

export const SCAN_DEFAULTS = { maxDepth: 3, maxEntries: 4000 } as const;

/** Folders that are neither listed nor entered, wherever they are: dependencies, caches and build output. */
export const SCAN_SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set([
    'node_modules', '.git', '.gradle', '.godot', 'build', 'bin', 'dist', 'out', 'target', '.venv', 'venv', '__pycache__'
]);

interface Entry {
    name: string;
    isDirectory: boolean;
}

interface Listing {
    /** Sorted by name. */
    entries: Entry[];
    /** True when the folder holds more than the limit allowed to take. */
    more: boolean;
}

interface Folder {
    absolute: string;
    /** Empty for the scanned folder itself. */
    relative: string;
}

/** A count from the options: the default when it is left out or not a number, and never negative or fractional. */
function wholeNumber(value: number | undefined, fallback: number): number {
    return typeof value === 'number' && !Number.isNaN(value) ? Math.max(0, Math.floor(value)) : fallback;
}

/**
 * Reads up to `limit` entries of one folder, leaving out the skipped folders. Entries are read one at a time, so a
 * folder with a million files costs no more than the limit. A folder that cannot be read counts as empty.
 */
async function listFolder(folder: string, limit: number, signal: AbortSignal | undefined): Promise<Listing> {
    const entries: Entry[] = [];
    let more = false;
    try {
        // Leaving the loop early closes the folder handle, and so does an error.
        for await (const entry of await fs.opendir(folder)) {
            if (signal?.aborted) {
                break;
            }
            // A link is listed like a file and never entered: isDirectory() is false for it, whatever it points to.
            const isDirectory = entry.isDirectory();
            if (isDirectory && SCAN_SKIPPED_DIRECTORIES.has(entry.name)) {
                continue;
            }
            if (entries.length >= limit) {
                more = true;
                break;
            }
            entries.push({ name: entry.name, isDirectory });
        }
    } catch {
        // Missing, not a folder, no permission, or it went away while being read: keep what was read so far.
    }
    signal?.throwIfAborted();
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return { entries, more };
}

/**
 * Lists what is in a folder, for biome detection. Breadth-first: everything at one level comes before anything deeper,
 * so when a limit cuts the scan short it is the deep entries that are missing. Within a folder, entries are sorted by
 * name.
 *
 * Dependency, cache and build folders (`SCAN_SKIPPED_DIRECTORIES`) are left out; other dot-folders such as `.wpilib`
 * are not. Links are listed but never followed, so a loop cannot trap the scan and it never leaves the folder. A
 * folder that cannot be read is treated as empty: the scan never throws for that, also not when `root` itself is
 * missing. It only rejects when `options.signal` is aborted.
 */
export async function scanWorkspace(root: string, options: ScanOptions = {}): Promise<ScanResult> {
    const maxDepth = wholeNumber(options.maxDepth, SCAN_DEFAULTS.maxDepth);
    const maxEntries = wholeNumber(options.maxEntries, SCAN_DEFAULTS.maxEntries);
    const { signal } = options;
    signal?.throwIfAborted();

    const paths: string[] = [];
    if (typeof root !== 'string' || root.length === 0) {
        return { paths, truncated: false };
    }
    let level: Folder[] = [{ absolute: path.resolve(root), relative: '' }];
    for (let depth = 1; depth <= maxDepth && level.length > 0; depth++) {
        const nextLevel: Folder[] = [];
        for (const folder of level) {
            // With no room left this still looks for one more entry, which is what tells a full scan from a cut one.
            const listing = await listFolder(folder.absolute, maxEntries - paths.length, signal);
            for (const entry of listing.entries) {
                const relative = folder.relative ? `${folder.relative}/${entry.name}` : entry.name;
                paths.push(relative);
                if (entry.isDirectory) {
                    nextLevel.push({ absolute: path.join(folder.absolute, entry.name), relative });
                }
            }
            if (listing.more) {
                return { paths, truncated: true };
            }
        }
        level = nextLevel;
    }
    return { paths, truncated: false };
}
