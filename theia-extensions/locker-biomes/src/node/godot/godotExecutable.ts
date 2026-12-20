// SPDX-License-Identifier: MIT

import { promises as fs, constants as fsConstants } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { runProcess } from './process.js';

export const GODOT_FLATPAK_ID = 'org.godotengine.Godot';

export type GodotExecutableSource = 'configured' | 'path' | 'flatpak' | 'common-location';

/** How to start Godot: spawn `command` with `baseArgs` followed by Godot's own arguments. */
export interface GodotExecutable {
    command: string;
    baseArgs: string[];
    source: GodotExecutableSource;
    /** Set when Godot runs inside the Flatpak sandbox, which only sees the host paths it is granted. */
    flatpakAppId?: string;
}

export interface GodotVersion {
    /** Exactly what `--version` printed, e.g. `4.7.2.stable.flathub.ed1daf0bf`. */
    raw: string;
    major: number;
    minor: number;
    patch: number;
    /** `stable`, `beta2`, `rc1`, `dev3`... */
    status?: string;
    /** `4.7.2`, or `4.3` when the patch number is 0. */
    label: string;
}

export interface FindGodotOptions {
    /** Path to a Godot binary from the user's settings. Ignored if it does not exist. */
    configuredPath?: string;
    /** Searched for Godot (PATH and so on) and given to the `flatpak info` probe. Defaults to `process.env`. */
    env?: NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    homeDir?: string;
}

/**
 * Looks for Godot in this order: the configured path, `godot`/`godot4` on PATH, the
 * Flatpak app (user or system install), then well-known install folders.
 */
export async function findGodotExecutable(options: FindGodotOptions = {}): Promise<GodotExecutable | undefined> {
    const env = options.env ?? process.env;
    const platform = options.platform ?? process.platform;
    const home = options.homeDir ?? os.homedir();

    const configured = options.configuredPath?.trim();
    if (configured) {
        // On macOS people point at the .app bundle rather than the binary inside it.
        const candidates = configured.endsWith('.app') ? [path.join(configured, 'Contents', 'MacOS', 'Godot')] : [configured];
        for (const candidate of candidates) {
            if (await isExecutableFile(candidate)) {
                return { command: candidate, baseArgs: [], source: 'configured' };
            }
        }
    }

    for (const name of ['godot', 'godot4']) {
        const found = await findOnPath(name, env, platform);
        if (found) {
            return { command: found, baseArgs: [], source: 'path' };
        }
    }

    if (platform === 'linux') {
        const flatpak = await findOnPath('flatpak', env, platform);
        if (flatpak && await flatpakHasApp(flatpak, GODOT_FLATPAK_ID, env)) {
            return {
                command: flatpak,
                // --die-with-parent: without it, killing `flatpak run` leaves the sandboxed Godot alive.
                baseArgs: ['run', '--die-with-parent', GODOT_FLATPAK_ID],
                source: 'flatpak',
                flatpakAppId: GODOT_FLATPAK_ID
            };
        }
    }

    for (const candidate of commonLocations(platform, home, env)) {
        if (await isExecutableFile(candidate)) {
            return { command: candidate, baseArgs: [], source: 'common-location' };
        }
    }
    return undefined;
}

/**
 * Full command line for one Godot run.
 *
 * `accessPaths` are host folders the run must read or write. A native Godot ignores them. For
 * Flatpak they become `--filesystem=` grants that last for this run only (the user's saved
 * overrides are not touched); without a grant the sandbox cannot see e.g. `/tmp`.
 */
export function godotCommandLine(
    executable: GodotExecutable,
    godotArgs: string[],
    accessPaths: string[] = []
): { command: string; args: string[] } {
    const { command, baseArgs, flatpakAppId } = executable;
    const appIndex = flatpakAppId ? baseArgs.indexOf(flatpakAppId) : -1;
    if (appIndex < 0) {
        return { command, args: [...baseArgs, ...godotArgs] };
    }
    const grants = accessPaths.map(p => `--filesystem=${p}`);
    return { command, args: [...baseArgs.slice(0, appIndex), ...grants, ...baseArgs.slice(appIndex), ...godotArgs] };
}

/** Short text for messages, e.g. `flatpak run org.godotengine.Godot` or the binary path. */
export function describeGodotExecutable(executable: GodotExecutable): string {
    return executable.flatpakAppId ? `flatpak run ${executable.flatpakAppId}` : executable.command;
}

export function parseGodotVersion(output: string): GodotVersion | undefined {
    for (const line of output.split(/\r?\n/).reverse()) {
        const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:\.([a-z]+\d*))?/.exec(line.trim());
        if (match) {
            const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
            return {
                raw: line.trim(),
                major,
                minor,
                patch,
                status: match[4],
                label: patch > 0 ? `${major}.${minor}.${patch}` : `${major}.${minor}`
            };
        }
    }
    return undefined;
}

const versionCache = new Map<string, Promise<GodotVersion | undefined>>();

/**
 * Asks the executable for its version (`--version`). Cached per executable once it succeeds.
 * `env` is the environment Godot runs with when it has to be asked (default `process.env`).
 */
export function getGodotVersion(executable: GodotExecutable, env?: NodeJS.ProcessEnv): Promise<GodotVersion | undefined> {
    const key = JSON.stringify([executable.command, executable.baseArgs]);
    let pending = versionCache.get(key);
    if (!pending) {
        pending = queryVersion(executable, env);
        versionCache.set(key, pending);
        // A failure is not remembered, so installing Godot later is picked up.
        pending.then(version => {
            if (!version) {
                versionCache.delete(key);
            }
        }, () => versionCache.delete(key));
    }
    return pending;
}

async function queryVersion(executable: GodotExecutable, env: NodeJS.ProcessEnv | undefined): Promise<GodotVersion | undefined> {
    const { command, args } = godotCommandLine(executable, ['--version']);
    const result = await runProcess(command, args, { env, timeoutMs: 30_000, maxOutputChars: 4000 });
    return result.spawnError ? undefined : parseGodotVersion(result.stdout);
}

async function isExecutableFile(file: string): Promise<boolean> {
    try {
        if (!(await fs.stat(file)).isFile()) {
            return false;
        }
        await fs.access(file, fsConstants.X_OK);
        return true;
    } catch {
        return false;
    }
}

async function findOnPath(name: string, env: NodeJS.ProcessEnv, platform: NodeJS.Platform): Promise<string | undefined> {
    const isWindows = platform === 'win32';
    const dirs = (env.PATH ?? env.Path ?? '').split(isWindows ? ';' : ':').filter(Boolean);
    const extensions = isWindows ? (env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
    for (const dir of dirs) {
        for (const extension of extensions) {
            const candidate = path.join(dir, name + extension);
            if (await isExecutableFile(candidate)) {
                return candidate;
            }
        }
    }
    return undefined;
}

/** `flatpak info` looks in both the user and the system installation. */
async function flatpakHasApp(flatpak: string, appId: string, env: NodeJS.ProcessEnv): Promise<boolean> {
    const result = await runProcess(flatpak, ['info', appId], { env, timeoutMs: 15_000, maxOutputChars: 4000 });
    return !result.spawnError && result.exitCode === 0;
}

/** Best effort and UNTESTED: these were written without a macOS or Windows machine to check on. */
function commonLocations(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string[] {
    if (platform === 'darwin') {
        return [
            '/Applications/Godot.app/Contents/MacOS/Godot',
            '/Applications/Godot_mono.app/Contents/MacOS/Godot',
            path.join(home, 'Applications', 'Godot.app', 'Contents', 'MacOS', 'Godot')
        ];
    }
    if (platform === 'win32') {
        const localAppData = env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
        const programFiles = env.ProgramFiles ?? 'C:\\Program Files';
        return [
            path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'godot.exe'),
            path.join(home, 'scoop', 'shims', 'godot.exe'),
            path.join(programFiles, 'Godot', 'Godot.exe'),
            path.join(programFiles, 'Godot', 'godot.exe')
        ];
    }
    return [];
}
