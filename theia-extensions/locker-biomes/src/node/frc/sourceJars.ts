// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { JarEntry, listJarEntries, UnzipMissingError } from './jar.js';

export interface SourceJar {
    path: string;
    /** Maven artifact id, e.g. `wpimath-java`. */
    artifact: string;
    /** Maven group id, e.g. `org.wpilib.wpimath`. */
    group: string;
    /** 0 = WPILib robot library, 1 = other robot (vendor) library, 2 = build tooling and third-party code. */
    rank: number;
}

export interface IndexedClass {
    name: string;
    /** Package taken from the folder inside the jar. */
    packageName: string;
    /** Path of the `.java` file inside the jar. */
    entry: string;
    jar: SourceJar;
}

export interface JarIndex {
    jar: SourceJar;
    /** The `.java` files in archive order. */
    javaEntries: JarEntry[];
    classes: IndexedClass[];
    /** Set when the jar could not be listed (e.g. a corrupt download); it then has no classes. */
    error?: string;
}

const SOURCES_SUFFIX = '-sources.jar';
// Only used to rank results: every sources jar in the install is searched, whatever its group.
const WPILIB_GROUPS = /^(org\.wpilib|edu\.wpi\.first)(\.|$)/;
const JAR_LIST_TTL_MS = 60_000;
const INDEX_CONCURRENCY = 8;

function describeJar(mavenRoot: string, jarPath: string): SourceJar {
    // Maven layout: <group folders>/<artifact>/<version>/<artifact>-<version>-sources.jar
    const parts = path.relative(mavenRoot, jarPath).split(path.sep);
    const artifact = parts.length >= 3 ? parts[parts.length - 3] : path.basename(jarPath, SOURCES_SUFFIX);
    const group = parts.slice(0, Math.max(0, parts.length - 3)).join('.');
    const isRobotLibrary = /-java$/.test(artifact);
    const rank = isRobotLibrary && WPILIB_GROUPS.test(group) ? 0 : isRobotLibrary ? 1 : 2;
    return { path: jarPath, artifact, group, rank };
}

async function walk(dir: string, found: string[]): Promise<void> {
    let entries: import('node:fs').Dirent[];
    try {
        entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
        return;
    }
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            await walk(full, found);
        } else if (entry.name.endsWith(SOURCES_SUFFIX)) {
            found.push(full);
        }
    }
}

const jarLists = new Map<string, { readAt: number; jars: Promise<SourceJar[]> }>();

/** Every `*-sources.jar` under a Maven folder, best-ranked first and newest version first within an artifact. */
export function findSourceJars(mavenRoot: string): Promise<SourceJar[]> {
    const cached = jarLists.get(mavenRoot);
    if (cached && Date.now() - cached.readAt < JAR_LIST_TTL_MS) {
        return cached.jars;
    }
    const jars = (async () => {
        const found: string[] = [];
        await walk(mavenRoot, found);
        return found
            .map(jarPath => describeJar(mavenRoot, jarPath))
            .sort((a, b) => a.rank - b.rank
                || a.group.localeCompare(b.group)
                || a.artifact.localeCompare(b.artifact)
                || b.path.localeCompare(a.path, undefined, { numeric: true }));
    })();
    jarLists.set(mavenRoot, { readAt: Date.now(), jars });
    return jars;
}

const jarIndexes = new Map<string, { stamp: string; index: Promise<JarIndex> }>();

async function buildJarIndex(jar: SourceJar, env?: NodeJS.ProcessEnv): Promise<JarIndex> {
    const javaEntries = (await listJarEntries(jar.path, undefined, env)).filter(entry => entry.name.endsWith('.java'));
    const classes: IndexedClass[] = [];
    for (const entry of javaEntries) {
        const slash = entry.name.lastIndexOf('/');
        const name = entry.name.slice(slash + 1, -'.java'.length);
        if (name !== 'package-info' && name !== 'module-info') {
            classes.push({ name, packageName: slash === -1 ? '' : entry.name.slice(0, slash).replace(/\//g, '.'), entry: entry.name, jar });
        }
    }
    return { jar, javaEntries, classes };
}

/**
 * Lists the classes of one jar. The list is built once and kept in memory until the jar file changes.
 * `env` is the environment for `unzip` when the jar has to be read (default `process.env`).
 */
export async function indexSourceJar(jar: SourceJar, env?: NodeJS.ProcessEnv): Promise<JarIndex> {
    const stat = await fs.stat(jar.path);
    const stamp = `${stat.mtimeMs}:${stat.size}`;
    const cached = jarIndexes.get(jar.path);
    if (cached && cached.stamp === stamp) {
        return cached.index;
    }
    const index = buildJarIndex(jar, env);
    jarIndexes.set(jar.path, { stamp, index });
    // A failed listing must not stay cached, or one transient error would stick for good.
    index.catch(() => {
        if (jarIndexes.get(jar.path)?.index === index) {
            jarIndexes.delete(jar.path);
        }
    });
    return index;
}

/** Class lists for every sources jar of a WPILib install (`<install>/maven`). `env` is the environment for `unzip` (default `process.env`). */
export async function loadSourceIndex(mavenRoot: string, env?: NodeJS.ProcessEnv): Promise<JarIndex[]> {
    const jars = await findSourceJars(mavenRoot);
    const indexes: JarIndex[] = new Array(jars.length);
    let next = 0;
    const worker = async (): Promise<void> => {
        while (next < jars.length) {
            const slot = next++;
            try {
                indexes[slot] = await indexSourceJar(jars[slot], env);
            } catch (error) {
                // Without unzip nothing can be read, so say so; a single bad jar is just skipped.
                if (error instanceof UnzipMissingError) {
                    throw error;
                }
                indexes[slot] = { jar: jars[slot], javaEntries: [], classes: [], error: error instanceof Error ? error.message : String(error) };
            }
        }
    };
    await Promise.all(Array.from({ length: Math.min(INDEX_CONCURRENCY, jars.length) }, worker));
    return indexes;
}

export function clearSourceIndexCache(): void {
    jarLists.clear();
    jarIndexes.clear();
}
