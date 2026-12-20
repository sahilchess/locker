// SPDX-License-Identifier: MIT

import * as fs from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Set by the app's start script to the folder of built-in biomes, because only that script knows whether it
 * runs from the repository or from an installed app. Also the way to point a test run at other biomes.
 */
export const BIOMES_DIR_VARIABLE = 'LOCKER_BIOMES_DIR';

export interface BiomePathEnvironment {
    env?: NodeJS.ProcessEnv;
    /** Folder of the application: `applications/electron` in the repository, `resources/app.asar` when installed. */
    appPath?: string;
    /** Electron's resources folder, when there is one. */
    resourcesPath?: string;
}

/**
 * The folders that may hold the built-in biomes, most trusted first: the one the start script names, the one an
 * installed app ships next to its code, and the one at the top of the repository.
 */
export function biomeDirCandidates(environment: BiomePathEnvironment = {}): string[] {
    const env = environment.env ?? process.env;
    const appPath = environment.appPath ?? env.THEIA_APP_PROJECT_PATH ?? process.cwd();
    const resourcesPath = environment.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath;
    const candidates: string[] = [];
    const named = env[BIOMES_DIR_VARIABLE];
    if (named && path.isAbsolute(named)) {
        candidates.push(named);
    }
    if (resourcesPath) {
        candidates.push(path.join(resourcesPath, 'app', 'biomes'));
    }
    if (appPath.endsWith('.asar')) {
        candidates.push(path.join(path.dirname(appPath), 'app', 'biomes'));
    }
    candidates.push(path.resolve(appPath, '..', '..', 'biomes'));
    return [...new Set(candidates.map(candidate => path.normalize(candidate)))];
}

/** The first candidate that is a folder, or `undefined` when none is. */
export async function findBiomesDir(environment: BiomePathEnvironment = {}): Promise<string | undefined> {
    for (const candidate of biomeDirCandidates(environment)) {
        const isFolder = await fs.stat(candidate).then(stat => stat.isDirectory(), () => false);
        if (isFolder) {
            return candidate;
        }
    }
    return undefined;
}
