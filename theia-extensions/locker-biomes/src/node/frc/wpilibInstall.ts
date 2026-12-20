// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export interface WpilibInstall {
    /** Folder name of the install, e.g. `2026` or `2027_alpha7`. */
    year: string;
    /** Absolute path of the install folder. */
    path: string;
    /** `<path>/jdk` when the install ships a JDK. */
    jdkPath?: string;
    /** `<path>/maven` when the install ships the offline Maven repo (this is where the sources jars are). */
    mavenPath?: string;
}

export interface WpilibInstallMatch {
    install: WpilibInstall;
    /** True when no install has exactly the requested year (or no year was given) and a different one was picked. */
    isFallback: boolean;
}

export interface WpilibInstallEnvironment {
    platform?: NodeJS.Platform;
    homeDir?: string;
    env?: NodeJS.ProcessEnv;
}

export interface WpilibInstallOptions extends WpilibInstallEnvironment {
    /** Folders that contain one sub-folder per WPILib year. Defaults to `wpilibInstallRoots()`. */
    roots?: string[];
}

/**
 * Folders that may hold WPILib installs on this OS, most common first.
 * Up to 2026 the installer used `~/wpilib` (Windows: `%PUBLIC%\wpilib`). The 2027 VS Code extension
 * looks in `$XDG_DATA_HOME/wpilib` (default `~/.local/share/wpilib`) on Linux and `~/.wpilib` on macOS,
 * so both generations are listed.
 */
export function wpilibInstallRoots(environment: WpilibInstallEnvironment = {}): string[] {
    const platform = environment.platform ?? process.platform;
    const homeDir = environment.homeDir ?? os.homedir();
    const env = environment.env ?? process.env;
    // Build paths with the target platform's rules so this stays correct when a platform is injected.
    const p = platform === 'win32' ? path.win32 : path.posix;
    if (platform === 'win32') {
        return [p.join(env.PUBLIC || 'C:\\Users\\Public', 'wpilib')];
    }
    const roots = [p.join(homeDir, 'wpilib')];
    if (platform === 'linux') {
        const xdg = env.XDG_DATA_HOME;
        const dataHome = xdg && xdg.trim() && p.isAbsolute(xdg) ? xdg : p.join(homeDir, '.local', 'share');
        roots.push(p.join(dataHome, 'wpilib'));
    } else {
        roots.push(p.join(homeDir, '.wpilib'));
    }
    return roots;
}

const YEAR_DIR = /^(\d{4})(.*)$/;
const STAGE_ORDER = ['alpha', 'beta', 'rc'];

interface ParsedYear {
    year: number;
    /** Position in alpha < beta < rc < (final release). */
    stage: number;
    stageNumber: number;
}

function parseYear(name: string): ParsedYear | undefined {
    const match = YEAR_DIR.exec(name);
    if (!match) {
        return undefined;
    }
    const suffix = /([a-z]+)[\s._-]*(\d*)/.exec(match[2].toLowerCase());
    if (!suffix) {
        return { year: Number(match[1]), stage: STAGE_ORDER.length, stageNumber: 0 };
    }
    const stage = STAGE_ORDER.indexOf(suffix[1]);
    return {
        year: Number(match[1]),
        // An unknown suffix is still a pre-release: sort it with the betas.
        stage: stage === -1 ? 1 : stage,
        stageNumber: suffix[2] ? Number(suffix[2]) : 0
    };
}

/** Sorts WPILib year names oldest first: `2026` < `2027_alpha7` < `2027_alpha10` < `2027_beta1` < `2027`. */
export function compareWpilibYears(a: string, b: string): number {
    const left = parseYear(a);
    const right = parseYear(b);
    if (!left || !right) {
        return left ? 1 : right ? -1 : a.localeCompare(b);
    }
    return left.year - right.year || left.stage - right.stage || left.stageNumber - right.stageNumber;
}

async function isDirectory(target: string): Promise<boolean> {
    try {
        return (await fs.stat(target)).isDirectory();
    } catch {
        return false;
    }
}

/** Every WPILib install found on this machine, newest first. Never throws. */
export async function listWpilibInstalls(options: WpilibInstallOptions = {}): Promise<WpilibInstall[]> {
    const roots = options.roots ?? wpilibInstallRoots(options);
    const installs: WpilibInstall[] = [];
    const seen = new Set<string>();
    for (const root of roots) {
        let names: string[];
        try {
            names = await fs.readdir(root);
        } catch {
            continue;
        }
        for (const name of names) {
            if (!YEAR_DIR.test(name)) {
                continue;
            }
            const installPath = path.join(root, name);
            const jdkPath = path.join(installPath, 'jdk');
            const mavenPath = path.join(installPath, 'maven');
            const [hasJdk, hasMaven] = await Promise.all([isDirectory(jdkPath), isDirectory(mavenPath)]);
            if (!hasJdk && !hasMaven) {
                continue;
            }
            // `~/wpilib/<year>` is often a symlink into another root: report each real folder once.
            const realPath = await fs.realpath(installPath).catch(() => installPath);
            if (seen.has(realPath)) {
                continue;
            }
            seen.add(realPath);
            installs.push({
                year: name,
                path: installPath,
                jdkPath: hasJdk ? jdkPath : undefined,
                mavenPath: hasMaven ? mavenPath : undefined
            });
        }
    }
    return installs.sort((a, b) => compareWpilibYears(b.year, a.year));
}

/**
 * Picks the install for a project year: the exact year if installed, otherwise the newest install
 * of the same calendar year, otherwise the newest install. Anything but an exact match is flagged as a fallback.
 */
export function pickWpilibInstall(installs: WpilibInstall[], projectYear?: string): WpilibInstallMatch | undefined {
    if (installs.length === 0) {
        return undefined;
    }
    const newestFirst = [...installs].sort((a, b) => compareWpilibYears(b.year, a.year));
    const wanted = projectYear?.trim().toLowerCase();
    if (wanted) {
        const exact = newestFirst.find(install => install.year.toLowerCase() === wanted);
        if (exact) {
            return { install: exact, isFallback: false };
        }
        const sameYear = newestFirst.find(install => install.year.slice(0, 4) === wanted.slice(0, 4));
        if (sameYear) {
            return { install: sameYear, isFallback: true };
        }
    }
    return { install: newestFirst[0], isFallback: true };
}

export async function findWpilibInstall(projectYear?: string, options: WpilibInstallOptions = {}): Promise<WpilibInstallMatch | undefined> {
    return pickWpilibInstall(await listWpilibInstalls(options), projectYear);
}
