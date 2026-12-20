// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { applyExtensionApiDocs } from './apiDocs.js';
import { API_INDEX_FORMAT, ApiClass, ApiIndexData } from './apiModel.js';
import { parseClassXml } from './apiXml.js';
import { GodotExecutable, GodotVersion, getGodotVersion, godotCommandLine } from './godotExecutable.js';
import { runProcess } from './process.js';

export interface ApiIndexOptions {
    executable: GodotExecutable;
    /** Folder holding one sub-folder per Godot version. Defaults to `~/.cache/locker/godot-docs`. */
    cacheDir?: string;
    signal?: AbortSignal;
    /** Environment for the Godot processes (version check, export) and for finding the default cache folder. Default: `process.env`. */
    env?: NodeJS.ProcessEnv;
}

/** The class reference of one Godot version, loaded in memory. */
export class GodotApiIndex {
    readonly classes = new Map<string, ApiClass>();
    private readonly namesByLowerCase = new Map<string, string>();

    constructor(readonly data: ApiIndexData) {
        for (const entry of data.classes) {
            this.classes.set(entry.name, entry);
            this.namesByLowerCase.set(entry.name.toLowerCase(), entry.name);
        }
    }

    /** Exact match first, then ignoring case (`characterbody2d`). */
    findClass(name: string): ApiClass | undefined {
        return this.classes.get(name) ?? this.classes.get(this.namesByLowerCase.get(name.toLowerCase()) ?? '');
    }

    /** The class followed by its ancestors, nearest first. */
    chain(start: ApiClass): ApiClass[] {
        const chain: ApiClass[] = [];
        let current: ApiClass | undefined = start;
        while (current && !chain.includes(current)) {
            chain.push(current);
            current = current.inherits ? this.classes.get(current.inherits) : undefined;
        }
        return chain;
    }
}

export function defaultDocsCacheDir(env: NodeJS.ProcessEnv = process.env): string {
    return path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'locker', 'godot-docs');
}

const EXPORT_TIMEOUT_MS = 240_000;
const loading = new Map<string, Promise<GodotApiIndex>>();

/**
 * Returns the API index for the given Godot, exporting it on first use (about 20 seconds,
 * once per Godot version) and reading the cached copy afterwards. Rejects with a readable
 * message if Godot cannot be run or the export produces nothing.
 */
export async function loadApiIndex(options: ApiIndexOptions): Promise<GodotApiIndex> {
    const version = await getGodotVersion(options.executable, options.env);
    if (!version) {
        throw new Error('Could not run Godot to read its version.');
    }
    if (version.major < 4) {
        throw new Error(`The API lookup needs Godot 4 or newer, but the installed Godot is ${version.label}.`);
    }
    const versionDir = path.join(options.cacheDir ?? defaultDocsCacheDir(options.env), version.raw.replace(/[^A-Za-z0-9._-]/g, '_'));
    let pending = loading.get(versionDir);
    if (!pending) {
        pending = readOrExport(options.executable, version, versionDir, options.signal, options.env);
        loading.set(versionDir, pending);
        // A failed or cancelled export must not be remembered.
        pending.catch(() => loading.delete(versionDir));
    }
    return pending;
}

async function readOrExport(
    executable: GodotExecutable, version: GodotVersion, versionDir: string, signal: AbortSignal | undefined, env: NodeJS.ProcessEnv | undefined
): Promise<GodotApiIndex> {
    const indexFile = path.join(versionDir, 'index.json');
    try {
        const cached = JSON.parse(await fs.readFile(indexFile, 'utf8')) as ApiIndexData;
        if (cached.format === API_INDEX_FORMAT && Array.isArray(cached.classes) && cached.classes.length > 0) {
            return new GodotApiIndex(cached);
        }
    } catch {
        // Missing or unreadable cache: export below.
    }
    const data = await exportApiIndex(executable, version, versionDir, signal, env);
    // Written under another name first so a concurrent reader never sees half a file.
    const temporary = `${indexFile}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(data));
    await fs.rename(temporary, indexFile);
    return new GodotApiIndex(data);
}

async function findXmlFiles(dir: string): Promise<string[]> {
    const found: string[] = [];
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            found.push(...await findXmlFiles(full));
        } else if (entry.name.endsWith('.xml')) {
            found.push(full);
        }
    }
    return found;
}

function lastLines(text: string, count: number): string {
    return text.trim().split('\n').slice(-count).join('\n');
}

async function exportApiIndex(
    executable: GodotExecutable, version: GodotVersion, versionDir: string, signal: AbortSignal | undefined, env: NodeJS.ProcessEnv | undefined
): Promise<ApiIndexData> {
    await fs.mkdir(versionDir, { recursive: true });
    // --doctool erases what it finds in its target, so it only ever gets a fresh private folder.
    const workDir = await fs.mkdtemp(path.join(versionDir, 'export-'));
    const run = async (godotArgs: string[]): Promise<string> => {
        const { command, args } = godotCommandLine(executable, ['--headless', ...godotArgs], [versionDir]);
        const result = await runProcess(command, args, { cwd: workDir, env, timeoutMs: EXPORT_TIMEOUT_MS, signal, maxOutputChars: 20_000 });
        if (result.aborted) {
            throw new Error('Cancelled while exporting the Godot class reference.');
        }
        return result.spawnError ?? (result.timedOut ? 'timed out' : lastLines(result.stderr, 5));
    };

    try {
        const xmlDir = path.join(workDir, 'xml');
        await fs.mkdir(xmlDir);
        const doctoolProblem = await run(['--doctool', xmlDir]);
        const classes = new Map<string, ApiClass>();
        for (const file of await findXmlFiles(xmlDir)) {
            const parsed = parseClassXml(await fs.readFile(file, 'utf8'));
            if (parsed) {
                classes.set(parsed.name, parsed);
            }
        }
        if (classes.size === 0) {
            throw new Error(`Godot ${version.label} did not export its class reference (--doctool)${doctoolProblem ? `: ${doctoolProblem}` : '.'}`);
        }

        // Writes extension_api.json into the working directory. A Godot too old to know the flag
        // would start its project manager and never exit, hence --quit; the index then has
        // signatures without descriptions.
        await run(['--dump-extension-api-with-docs', '--quit']);
        let described = 0;
        try {
            described = applyExtensionApiDocs(classes, JSON.parse(await fs.readFile(path.join(workDir, 'extension_api.json'), 'utf8')));
        } catch {
            // No dump: keep the signatures.
        }
        return {
            format: API_INDEX_FORMAT,
            godotVersion: version.raw,
            hasDescriptions: described > 0,
            classes: [...classes.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
        };
    } finally {
        await fs.rm(workDir, { recursive: true, force: true });
    }
}
