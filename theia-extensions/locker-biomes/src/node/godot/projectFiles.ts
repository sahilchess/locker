// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';

export interface ProjectFileList {
    /** Paths relative to the project folder, `/`-separated, sorted. */
    files: string[];
    /** True when the walk stopped early at `maxFiles` or `maxDepth`. */
    truncated: boolean;
}

/**
 * Lists the files Godot itself would scan: hidden folders (`.godot`, `.git`) and folders
 * holding a `.gdignore` are skipped. Bounded, so a huge or odd folder cannot stall a tool.
 */
export async function listProjectFiles(projectDir: string, maxFiles = 20_000, maxDepth = 12): Promise<ProjectFileList> {
    const files: string[] = [];
    let truncated = false;

    const walk = async (relativeDir: string, depth: number): Promise<void> => {
        let entries;
        try {
            entries = await fs.readdir(path.join(projectDir, relativeDir), { withFileTypes: true });
        } catch {
            return;
        }
        if (entries.some(entry => entry.name === '.gdignore')) {
            return;
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
            if (entry.name.startsWith('.')) {
                continue;
            }
            const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name;
            if (entry.isDirectory()) {
                if (depth >= maxDepth) {
                    truncated = true;
                } else {
                    await walk(relative, depth + 1);
                }
            } else if (entry.isFile()) {
                if (files.length >= maxFiles) {
                    truncated = true;
                    return;
                }
                files.push(relative);
            }
        }
    };

    await walk('', 0);
    return { files, truncated };
}

export function toResPath(relativePath: string): string {
    return `res://${relativePath}`;
}

/** Reads at most `maxBytes` from the start of a file; undefined if it cannot be read. */
export async function readFileStart(file: string, maxBytes: number): Promise<string | undefined> {
    let handle;
    try {
        handle = await fs.open(file, 'r');
        const buffer = Buffer.alloc(maxBytes);
        const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
        return buffer.toString('utf8', 0, bytesRead);
    } catch {
        return undefined;
    } finally {
        await handle?.close();
    }
}
