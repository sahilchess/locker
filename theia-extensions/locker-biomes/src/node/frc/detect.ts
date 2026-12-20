// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { findWpilibInstall, WpilibInstallMatch, WpilibInstallOptions } from './wpilibInstall.js';

export interface FrcVendordep {
    fileName: string;
    name: string;
    version: string;
    /** `wpilibYear` (2027+) or `frcYear` (2026 and older) from the vendordep JSON. */
    year?: string;
    uuid?: string;
    /** `groupId:artifactId` of each Java dependency. */
    javaArtifacts: string[];
    /** Vendordeps this one refuses to be installed next to (`conflictsWith` in the JSON). */
    conflictsWith: FrcVendordepConflict[];
}

export interface FrcVendordepConflict {
    uuid?: string;
    /** `offlineFileName` of the other vendordep, e.g. `CommandsV3.json`. */
    fileName?: string;
}

/** `both` means the v2 and v3 vendordeps are both present, which WPILib rejects at build time. */
export type FrcCommandsVersion = 'v2' | 'v3' | 'both' | 'none';

export interface FrcProjectInfo {
    /** Folder holding `build.gradle` / `.wpilib`: the workspace root or one of its direct sub-folders. */
    projectRoot: string;
    projectYear?: string;
    language?: string;
    /** Undefined when missing or unset (`-1` in the preferences file). */
    teamNumber?: number;
    gradleRioVersion?: string;
    vendordeps: FrcVendordep[];
    commandsVersion: FrcCommandsVersion;
    /** Simple name after `extends` in the robot class, e.g. `TimedRobot`. */
    robotBaseClass?: string;
    /** Fully qualified base class when the robot class imports it, e.g. `org.wpilib.framework.TimedRobot`. */
    robotBaseClassQualified?: string;
    /** Robot class file, relative to `projectRoot`. */
    robotClassFile?: string;
    wpilibInstall?: WpilibInstallMatch;
    /** Things that looked wrong while reading the project (bad JSON, missing files, year mismatches). */
    warnings: string[];
}

const PREFERENCES_FILE = path.join('.wpilib', 'wpilib_preferences.json');
const GRADLE_FILES = ['build.gradle', 'build.gradle.kts'];
const SKIPPED_DIRS = new Set(['node_modules', 'build', 'bin', 'out', 'dist']);

async function readText(file: string): Promise<string | undefined> {
    try {
        return await fs.readFile(file, 'utf8');
    } catch {
        return undefined;
    }
}

async function readBuildGradle(dir: string): Promise<string | undefined> {
    for (const name of GRADLE_FILES) {
        const text = await readText(path.join(dir, name));
        if (text !== undefined) {
            return text;
        }
    }
    return undefined;
}

async function isRobotProject(dir: string): Promise<boolean> {
    if (await readText(path.join(dir, PREFERENCES_FILE)) !== undefined) {
        return true;
    }
    const gradle = await readBuildGradle(dir);
    return gradle !== undefined && /GradleRIO/.test(gradle);
}

/** Returns the robot project folder: the workspace root itself, or else the first direct sub-folder that is one. */
export async function findRobotProject(workspaceRoot: string): Promise<string | undefined> {
    const root = path.resolve(workspaceRoot);
    if (await isRobotProject(root)) {
        return root;
    }
    let children: string[];
    try {
        const entries = await fs.readdir(root, { withFileTypes: true });
        children = entries
            .filter(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name))
            .map(entry => entry.name)
            .sort();
    } catch {
        return undefined;
    }
    for (const child of children) {
        const candidate = path.join(root, child);
        if (await isRobotProject(candidate)) {
            return candidate;
        }
    }
    return undefined;
}

function asString(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim()) {
        return value.trim();
    }
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : undefined;
}

function parseJsonObject(text: string): Record<string, unknown> | undefined {
    try {
        // Some hand-edited WPILib files start with a BOM, which JSON.parse rejects.
        const value: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
        return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
    } catch {
        return undefined;
    }
}

function objects(value: unknown): Array<Record<string, unknown>> {
    return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') as Array<Record<string, unknown>> : [];
}

/** Reads every vendordep JSON in a folder (a project's `vendordeps/`, or the one shipped in a WPILib install). */
export async function readVendordepFolder(dir: string, warnings: string[] = []): Promise<FrcVendordep[]> {
    let files: string[];
    try {
        files = (await fs.readdir(dir)).filter(name => name.toLowerCase().endsWith('.json')).sort();
    } catch {
        return [];
    }
    const vendordeps: FrcVendordep[] = [];
    for (const fileName of files) {
        const text = await readText(path.join(dir, fileName));
        const json = text === undefined ? undefined : parseJsonObject(text);
        if (!json) {
            warnings.push(`vendordeps/${fileName} is not valid JSON.`);
            continue;
        }
        vendordeps.push({
            fileName,
            name: asString(json.name) ?? fileName.replace(/\.json$/i, ''),
            version: asString(json.version) ?? 'unknown',
            year: asString(json.wpilibYear) ?? asString(json.frcYear),
            uuid: asString(json.uuid),
            javaArtifacts: objects(json.javaDependencies)
                .filter(dependency => typeof dependency.artifactId === 'string')
                .map(dependency => `${asString(dependency.groupId) ?? ''}:${dependency.artifactId}`),
            conflictsWith: objects(json.conflictsWith).map(conflict => ({ uuid: asString(conflict.uuid), fileName: asString(conflict.offlineFileName) }))
        });
    }
    return vendordeps;
}

// The v2 library was called "WPILib-New-Commands" (WPILibNewCommands.json, wpilibNewCommands-java) until 2026.
const COMMANDS_V2 = /commands?[\s_-]*v2|new[\s_-]*commands/i;
const COMMANDS_V3 = /commands?[\s_-]*v3/i;

export function detectCommandsVersion(vendordeps: FrcVendordep[]): FrcCommandsVersion {
    const matches = (pattern: RegExp): boolean => vendordeps.some(dep =>
        pattern.test(dep.name) || pattern.test(dep.fileName) || dep.javaArtifacts.some(artifact => pattern.test(artifact)));
    const v2 = matches(COMMANDS_V2);
    const v3 = matches(COMMANDS_V3);
    return v2 && v3 ? 'both' : v3 ? 'v3' : v2 ? 'v2' : 'none';
}

async function findJavaFiles(dir: string, limit: number, found: string[] = [], depth = 0): Promise<string[]> {
    if (depth > 12 || found.length >= limit) {
        return found;
    }
    let entries: import('node:fs').Dirent[];
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return found;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    // Files before sub-folders, so a Robot.java near the top is found before deep packages use up the limit.
    for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith('.java') && found.length < limit) {
            found.push(path.join(dir, entry.name));
        }
    }
    for (const entry of entries) {
        if (entry.isDirectory()) {
            await findJavaFiles(path.join(dir, entry.name), limit, found, depth + 1);
        }
    }
    return found;
}

function stripJavaComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, ' ');
}

interface RobotClass {
    file: string;
    baseClass: string;
    qualified?: string;
}

async function findRobotClass(projectRoot: string): Promise<RobotClass | undefined> {
    const files = await findJavaFiles(path.join(projectRoot, 'src', 'main', 'java'), 400);
    // Prefer the conventional Robot.java; otherwise accept any class that extends a "...Robot..." base.
    const ordered = [...files.filter(file => path.basename(file) === 'Robot.java'), ...files.filter(file => path.basename(file) !== 'Robot.java')];
    for (const file of ordered) {
        const text = await readText(file);
        if (text === undefined) {
            continue;
        }
        const source = stripJavaComments(text);
        const className = path.basename(file, '.java');
        const match = new RegExp(`\\bclass\\s+${className}\\b[^{;]*?\\bextends\\s+([\\w$.]+)`).exec(source);
        if (!match) {
            continue;
        }
        const baseClass = match[1].split('.').pop() as string;
        if (className !== 'Robot' && !/Robot/.test(baseClass)) {
            continue;
        }
        const imported = new RegExp(`\\bimport\\s+([\\w$.]+\\.${baseClass})\\s*;`).exec(source);
        return {
            file: path.relative(projectRoot, file),
            baseClass,
            qualified: match[1].includes('.') ? match[1] : imported ? imported[1] : undefined
        };
    }
    return undefined;
}

/**
 * Reads everything the agent needs to know about the robot project in (or one level below) `workspaceRoot`.
 * Returns undefined when there is no robot project. Missing or broken files only add warnings.
 */
export async function detectFrcProject(workspaceRoot: string, options: WpilibInstallOptions = {}): Promise<FrcProjectInfo | undefined> {
    const projectRoot = await findRobotProject(workspaceRoot);
    if (!projectRoot) {
        return undefined;
    }
    const warnings: string[] = [];
    const info: FrcProjectInfo = { projectRoot, vendordeps: [], commandsVersion: 'none', warnings };

    const preferencesText = await readText(path.join(projectRoot, PREFERENCES_FILE));
    if (preferencesText === undefined) {
        warnings.push('.wpilib/wpilib_preferences.json is missing.');
    } else {
        const preferences = parseJsonObject(preferencesText);
        if (!preferences) {
            warnings.push('.wpilib/wpilib_preferences.json is not valid JSON.');
        } else {
            info.projectYear = asString(preferences.projectYear);
            info.language = asString(preferences.currentLanguage);
            const team = Number(preferences.teamNumber);
            info.teamNumber = Number.isInteger(team) && team >= 0 ? team : undefined;
        }
    }

    const gradle = await readBuildGradle(projectRoot);
    if (gradle === undefined) {
        warnings.push('build.gradle is missing.');
    } else {
        const plugin = /["'][\w.]*\bGradleRIO["']\s*\)?\s*version\s*\(?\s*["']([^"']+)["']/.exec(gradle);
        info.gradleRioVersion = plugin ? plugin[1] : undefined;
        if (!plugin) {
            warnings.push('No GradleRIO plugin version found in build.gradle.');
        }
    }

    info.vendordeps = await readVendordepFolder(path.join(projectRoot, 'vendordeps'), warnings);
    info.commandsVersion = detectCommandsVersion(info.vendordeps);
    if (info.commandsVersion === 'both') {
        warnings.push('Both the Commands v2 and Commands v3 vendordeps are installed. They conflict: remove one.');
    }
    for (const dep of info.vendordeps) {
        if (dep.year && info.projectYear && dep.year !== info.projectYear) {
            warnings.push(`Vendordep "${dep.name}" targets ${dep.year} but the project year is ${info.projectYear}.`);
        }
    }

    const robot = await findRobotClass(projectRoot);
    if (robot) {
        info.robotBaseClass = robot.baseClass;
        info.robotBaseClassQualified = robot.qualified;
        info.robotClassFile = robot.file;
    }

    // Without a preferences file, the GradleRIO version (e.g. 2027.0.0-alpha-7) still gives the calendar year.
    const yearHint = info.projectYear ?? (info.gradleRioVersion ? info.gradleRioVersion.slice(0, 4) : undefined);
    info.wpilibInstall = await findWpilibInstall(yearHint, options);
    if (!info.wpilibInstall) {
        warnings.push('No WPILib installation was found on this machine.');
    } else if (info.wpilibInstall.isFallback && info.projectYear) {
        warnings.push(`WPILib ${info.projectYear} is not installed. Using the ${info.wpilibInstall.install.year} install instead, so APIs may differ.`);
    }
    return info;
}
