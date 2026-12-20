// SPDX-License-Identifier: MIT

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { BiomeMatch, detectBiomes } from '../common/biome-detect.js';
import { BIOME_LIMITS, BIOME_MANIFEST_FILE, GENERAL_BIOME_ID, LoadedBiome, PROJECT_OVERRIDE_PATH, ProjectBiomeOverride } from '../common/biome-manifest.js';
import { isBiomeId, parseBiomeManifestJson, parseProjectOverrideJson, showValue } from '../common/biome-validate.js';
import { ScanOptions, scanWorkspace } from './biome-scan.js';

export interface LoadedBiomes {
    /** The biomes that are fine to use: General first, then by name. */
    biomes: LoadedBiome[];
    /**
     * What went wrong or was ignored, one message each, starting with the file it is about (`frc/manifest.json: ...`).
     * Safe to show to the user. A biome with an error is not in `biomes`; one with only a warning is.
     */
    problems: string[];
}

export interface LoadedProjectOverride {
    /** Set when the project has a valid `.locker/locker-biome.json`. */
    override?: ProjectBiomeOverride;
    /** What is wrong with the file, or was ignored in it. Empty when the project has no such file. */
    problems: string[];
}

const [OVERRIDE_FOLDER, OVERRIDE_FILE] = PROJECT_OVERRIDE_PATH.split('/');

interface FileProblem {
    /** Why the file cannot be used, in a few words that fit after the file name. */
    problem: string;
    /** True when there is no such file at all. */
    missing: boolean;
}

function errorCode(error: unknown): string {
    return typeof error === 'object' && !!error && 'code' in error && typeof error.code === 'string' ? error.code : '';
}

function isMissing(error: unknown): boolean {
    const code = errorCode(error);
    return code === 'ENOENT' || code === 'ENOTDIR';
}

/** A few plain words for why a file or folder could not be read. Never includes a path. */
function reason(error: unknown): string {
    if (isMissing(error)) {
        return 'not found';
    }
    const code = errorCode(error);
    if (code === 'EACCES' || code === 'EPERM') {
        return 'cannot be read (permission denied)';
    }
    return code ? `cannot be read (${code})` : 'cannot be read';
}

function tooLarge(maxBytes: number): FileProblem {
    return { problem: `is too large (the limit is ${maxBytes / 1024} KB)`, missing: false };
}

/** True for a link (on Windows also a junction). False for anything else, and for something that is not there. */
async function isLink(file: string): Promise<boolean> {
    try {
        return (await fs.lstat(file)).isSymbolicLink();
    } catch {
        return false;
    }
}

/**
 * Reads a small UTF-8 text file. Only a regular file is read: a link is refused, so a biome or a project cannot make
 * Locker read (and then hand to the agent) a file from somewhere else on the machine. The folder the file is in is for
 * the caller to check. Never throws.
 */
async function readTextFile(file: string, maxBytes: number): Promise<string | FileProblem> {
    let bytes: Uint8Array;
    try {
        // lstat does not follow a link, so a link shows up as a link here and not as the file it points to.
        const stats = await fs.lstat(file);
        if (!stats.isFile()) {
            return { problem: stats.isSymbolicLink() ? 'is a link, which is not read' : 'is not a file', missing: false };
        }
        if (stats.size > maxBytes) {
            return tooLarge(maxBytes);
        }
        bytes = await fs.readFile(file);
    } catch (error) {
        return { problem: reason(error), missing: isMissing(error) };
    }
    // Checked again in case the file grew between the two calls.
    if (bytes.length > maxBytes) {
        return tooLarge(maxBytes);
    }
    try {
        // Strips a byte order mark, and refuses bytes that are not UTF-8 instead of turning them into garbage.
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return { problem: 'is not UTF-8 text', missing: false };
    }
}

async function loadBiome(dir: string, folderName: string, problems: string[]): Promise<LoadedBiome | undefined> {
    const manifestName = `${folderName}/${BIOME_MANIFEST_FILE}`;
    const manifestText = await readTextFile(path.join(dir, BIOME_MANIFEST_FILE), BIOME_LIMITS.maxFileLength);
    if (typeof manifestText !== 'string') {
        problems.push(`${manifestName}: ${manifestText.problem}`);
        return undefined;
    }
    const parsed = parseBiomeManifestJson(manifestText);
    if (!parsed.ok) {
        problems.push(...parsed.errors.map(error => `${manifestName}: ${error}`));
        return undefined;
    }
    problems.push(...parsed.warnings.map(warning => `${manifestName}: ${warning}`));
    const manifest = parsed.value;
    if (manifest.id !== folderName) {
        problems.push(`${manifestName}: id: "${manifest.id}" must be the same as the name of its folder, "${folderName}"`);
        return undefined;
    }
    // `agent.prompt` is a plain file name (the validator allows no slashes), so this stays inside the biome's folder.
    const promptName = `${folderName}/${manifest.agent.prompt}`;
    const prompt = await readTextFile(path.join(dir, manifest.agent.prompt), BIOME_LIMITS.maxPromptBytes);
    if (typeof prompt !== 'string') {
        problems.push(`${promptName}: ${prompt.problem}`);
        return undefined;
    }
    if (prompt.trim() === '') {
        problems.push(`${promptName}: is empty, so this biome tells the agent nothing`);
    }
    return { manifest, prompt, dir };
}

function compareText(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** General first, then by name without regard to case, then by id so the order never depends on the file system. */
function compareBiomes(a: LoadedBiome, b: LoadedBiome): number {
    const rank = (biome: LoadedBiome): number => (biome.manifest.id === GENERAL_BIOME_ID ? 0 : 1);
    return rank(a) - rank(b)
        || compareText(a.manifest.name.toLowerCase(), b.manifest.name.toLowerCase())
        || compareText(a.manifest.id, b.manifest.id);
}

/**
 * Loads every biome in a folder of biomes (`<biomesDir>/<id>/manifest.json` plus the prompt file it names). Each
 * sub-folder is its own biome, and its name has to be the biome's id. A biome that is broken in any way is left out
 * and explained in `problems`; it never stops the others from loading. Never throws.
 */
export async function loadBuiltinBiomes(biomesDir: string): Promise<LoadedBiomes> {
    const biomes: LoadedBiome[] = [];
    const problems: string[] = [];
    let entries;
    try {
        entries = await fs.readdir(biomesDir, { withFileTypes: true });
    } catch (error) {
        return { biomes, problems: [`Biomes folder ${reason(error)}`] };
    }
    entries.sort((a, b) => compareText(a.name, b.name));
    for (const entry of entries) {
        // Stray files (a README, .DS_Store) and hidden folders are not biomes and not worth a message.
        if (entry.name.startsWith('.') || entry.isFile()) {
            continue;
        }
        if (!entry.isDirectory()) {
            problems.push(`${showValue(entry.name)}: is not a folder (links are not followed), so it is not loaded as a biome`);
        } else if (!isBiomeId(entry.name)) {
            problems.push(`${showValue(entry.name)}: the folder name is not a biome id. `
                + `Use a lowercase letter, then lowercase letters, digits and dashes (up to ${BIOME_LIMITS.idMaxLength} characters)`);
        } else {
            const biome = await loadBiome(path.resolve(biomesDir, entry.name), entry.name, problems);
            if (biome) {
                biomes.push(biome);
            }
        }
    }
    return { biomes: biomes.sort(compareBiomes), problems };
}

/**
 * Reads the project's own `.locker/locker-biome.json`, if it has one. A project without the file is normal and gives
 * no problems. Neither the file nor the `.locker` folder may be a link. Never throws.
 */
export async function loadProjectOverride(workspaceRoot: string): Promise<LoadedProjectOverride> {
    // An empty path would be read as the current folder of the process, which is never what was meant.
    if (typeof workspaceRoot !== 'string' || workspaceRoot.length === 0) {
        return { problems: [] };
    }
    const folder = path.join(workspaceRoot, OVERRIDE_FOLDER);
    if (await isLink(folder)) {
        return { problems: [`${OVERRIDE_FOLDER}: is a link, which is not followed`] };
    }
    const text = await readTextFile(path.join(folder, OVERRIDE_FILE), BIOME_LIMITS.maxFileLength);
    if (typeof text !== 'string') {
        return { problems: text.missing ? [] : [`${PROJECT_OVERRIDE_PATH}: ${text.problem}`] };
    }
    const parsed = parseProjectOverrideJson(text);
    if (!parsed.ok) {
        return { problems: parsed.errors.map(error => `${PROJECT_OVERRIDE_PATH}: ${error}`) };
    }
    return { override: parsed.value, problems: parsed.warnings.map(warning => `${PROJECT_OVERRIDE_PATH}: ${warning}`) };
}

/**
 * Looks at what is in the opened folder and returns the biomes it looks like, best first (see `detectBiomes`). Empty
 * when nothing matches. Rejects only when `options.signal` is aborted.
 */
export async function detectWorkspaceBiome(root: string, biomes: readonly LoadedBiome[], options?: ScanOptions): Promise<BiomeMatch[]> {
    const scan = await scanWorkspace(root, options);
    return detectBiomes(biomes.map(biome => biome.manifest), scan.paths);
}
