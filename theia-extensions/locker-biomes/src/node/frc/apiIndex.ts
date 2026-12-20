// SPDX-License-Identifier: MIT

import * as path from 'node:path';
import { nameMatch, parseApiQuery, ParsedApiQuery } from './apiQuery.js';
import { ApiClassMatch, ApiMemberMatch, ApiSearchOptions, ApiSearchResult } from './apiTypes.js';
import { readJarEntries, readJarEntry } from './jar.js';
import { javadocSummary, javadocText } from './javadoc.js';
import { JavaFile, JavaMember, JavaMemberKind, JavaType, scanJavaSource } from './javaScan.js';
import { IndexedClass, JarIndex, loadSourceIndex } from './sourceJars.js';

const DEFAULT_MAX_CLASSES = 5;
const MAX_SUPERTYPES = 16;
const MAX_OTHER_CLASSES = 20;
const MAX_PACKAGES = 5;
const MAX_PACKAGE_CLASSES = 60;

function qualified(packageName: string, name: string): string {
    return packageName ? `${packageName}.${name}` : name;
}

function throwIfAborted(signal: AbortSignal | undefined): void {
    if (signal?.aborted) {
        const error = new Error('The WPILib API search was cancelled.');
        error.name = 'AbortError';
        throw error;
    }
}

function toMatch(member: JavaMember, owner: JavaType, mainType: JavaType, inheritedFrom?: string): ApiMemberMatch {
    return {
        kind: member.kind,
        name: member.name,
        signature: member.signature,
        doc: javadocText(member.javadoc),
        deprecated: member.deprecated,
        declaredIn: owner === mainType ? undefined : owner.path,
        inheritedFrom
    };
}

interface LoadedClass {
    indexed: IndexedClass;
    file: JavaFile;
    /** The type named like the file, or the first type found. */
    mainType?: JavaType;
    qualifiedName: string;
}

class ApiSearch {
    private readonly classes: IndexedClass[] = [];
    private readonly byQualifiedName = new Map<string, IndexedClass>();
    private readonly loaded = new Map<IndexedClass, Promise<LoadedClass>>();

    constructor(private readonly indexes: JarIndex[], private readonly options: ApiSearchOptions) {
        // Jars arrive best-ranked first, so the first copy of a class (e.g. of two gson versions) wins.
        for (const index of indexes) {
            for (const indexed of index.classes) {
                const key = qualified(indexed.packageName, indexed.name);
                if (!this.byQualifiedName.has(key)) {
                    this.byQualifiedName.set(key, indexed);
                    this.classes.push(indexed);
                }
            }
        }
    }

    private warning(indexed: IndexedClass): string | undefined {
        return this.options.artifactWarnings ? this.options.artifactWarnings[indexed.jar.artifact] : undefined;
    }

    private compare = (a: IndexedClass, b: IndexedClass): number =>
        a.jar.rank - b.jar.rank
        || Number(this.warning(a) !== undefined) - Number(this.warning(b) !== undefined)
        || a.name.length - b.name.length
        || qualified(a.packageName, a.name).localeCompare(qualified(b.packageName, b.name));

    /** Drops build-tooling and third-party classes when a robot library has a match: they would only be noise. */
    private preferRobotLibraries(classes: IndexedClass[]): IndexedClass[] {
        const robot = classes.filter(indexed => indexed.jar.rank <= 1);
        return (robot.length > 0 ? robot : classes).sort(this.compare);
    }

    private load(indexed: IndexedClass): Promise<LoadedClass> {
        let loading = this.loaded.get(indexed);
        if (!loading) {
            loading = readJarEntry(indexed.jar.path, indexed.entry, this.options.signal, this.options.env).then(text => this.toLoaded(indexed, scanJavaSource(text)));
            this.loaded.set(indexed, loading);
        }
        return loading;
    }

    private toLoaded(indexed: IndexedClass, file: JavaFile): LoadedClass {
        const mainType = file.types.find(type => type.path === indexed.name) ?? file.types[0];
        return { indexed, file, mainType, qualifiedName: qualified(file.packageName ?? indexed.packageName, indexed.name) };
    }

    private describe(loaded: LoadedClass): ApiClassMatch {
        const { indexed, mainType } = loaded;
        const warning = this.warning(indexed);
        return {
            qualifiedName: loaded.qualifiedName,
            packageName: loaded.file.packageName ?? indexed.packageName,
            className: indexed.name,
            kind: mainType ? mainType.kind : 'unknown',
            jar: indexed.jar.path,
            artifact: indexed.jar.artifact,
            declaration: mainType ? mainType.signature : '',
            summary: mainType ? javadocSummary(mainType.javadoc) : '',
            deprecated: mainType ? mainType.deprecated : false,
            members: [],
            overview: [],
            notes: warning ? [warning] : [],
            memberFound: true
        };
    }

    /** Members of the class file (main type first, then nested types) whose name matches best. */
    private matchingMembers(loaded: LoadedClass, memberName: string, maxTier: number, inheritedFrom?: string): { tier: number; members: ApiMemberMatch[] } {
        const mainType = loaded.mainType;
        if (!mainType) {
            return { tier: -1, members: [] };
        }
        const types = [mainType, ...loaded.file.types.filter(type => type !== mainType && type.isPublicApi && type.path.startsWith(`${mainType.path}.`))];
        let best = -1;
        let members: ApiMemberMatch[] = [];
        for (const type of types) {
            for (const member of type.members) {
                const tier = nameMatch(member.name, memberName);
                if (tier === -1 || tier > maxTier) {
                    continue;
                }
                if (best === -1 || tier < best) {
                    best = tier;
                    members = [];
                }
                if (tier === best) {
                    members.push(toMatch(member, type, mainType, inheritedFrom));
                }
            }
        }
        return { tier: best, members };
    }

    private resolveSupertype(name: string, from: LoadedClass): IndexedClass | undefined {
        if (name.includes('.')) {
            return this.byQualifiedName.get(name);
        }
        const packageName = from.file.packageName ?? from.indexed.packageName;
        const imported = from.file.imports.find(candidate => candidate.endsWith(`.${name}`));
        const wildcards = from.file.imports.filter(candidate => candidate.endsWith('.*')).map(candidate => candidate.slice(0, -2));
        const candidates = [imported, qualified(packageName, name), ...wildcards.map(wildcard => `${wildcard}.${name}`)];
        for (const candidate of candidates) {
            const found = candidate ? this.byQualifiedName.get(candidate) : undefined;
            if (found) {
                return found;
            }
        }
        return undefined;
    }

    /** Looks for the member in superclasses and interfaces, nearest first. */
    private async inheritedMembers(start: LoadedClass, memberName: string): Promise<ApiMemberMatch[]> {
        const visited = new Set<IndexedClass>([start.indexed]);
        let level = [start];
        while (level.length > 0 && visited.size <= MAX_SUPERTYPES) {
            const parents: LoadedClass[] = [];
            for (const child of level) {
                for (const name of child.mainType ? child.mainType.supertypes : []) {
                    const parent = this.resolveSupertype(name, child);
                    if (parent && !visited.has(parent) && visited.size <= MAX_SUPERTYPES) {
                        visited.add(parent);
                        parents.push(await this.load(parent));
                    }
                }
            }
            const found: ApiMemberMatch[] = [];
            for (const parent of parents) {
                found.push(...this.matchingMembers(parent, memberName, 1, parent.qualifiedName).members);
            }
            if (found.length > 0) {
                return found;
            }
            level = parents;
        }
        return [];
    }

    private async classWithMember(indexed: IndexedClass, memberName: string): Promise<ApiClassMatch> {
        const loaded = await this.load(indexed);
        const match = this.describe(loaded);
        const own = this.matchingMembers(loaded, memberName, 1);
        match.members = own.members.length > 0 ? own.members : await this.inheritedMembers(loaded, memberName);
        if (match.members.length === 0) {
            match.memberFound = false;
            const similar = this.matchingMembers(loaded, memberName, 3);
            if (similar.members.length > 0) {
                match.notes.push(`${indexed.name} has no member named "${memberName}". Closest names:`);
                match.members = similar.members;
            } else {
                match.notes.push(`${indexed.name} has no member named "${memberName}" (it may have been renamed or removed in this WPILib version). Its public members:`);
                match.overview = this.overview(loaded);
            }
        }
        return match;
    }

    private overview(loaded: LoadedClass): ApiMemberMatch[] {
        const mainType = loaded.mainType;
        if (!mainType) {
            return [];
        }
        const order: JavaMemberKind[] = ['constructor', 'method', 'constant', 'component', 'field', 'type'];
        return mainType.members
            .map(member => ({ ...toMatch(member, mainType, mainType), doc: '' }))
            .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    }

    /** Classes whose name matches best (see `nameMatch`), no worse than `maxTier`. */
    private bestClasses(className: string, packageName: string | undefined, maxTier: number): IndexedClass[] {
        let best = -1;
        let classes: IndexedClass[] = [];
        for (const indexed of this.classes) {
            if (packageName !== undefined && indexed.packageName !== packageName) {
                continue;
            }
            const tier = nameMatch(indexed.name, className);
            if (tier === -1 || tier > maxTier) {
                continue;
            }
            if (best === -1 || tier < best) {
                best = tier;
                classes = [];
            }
            if (tier === best) {
                classes.push(indexed);
            }
        }
        return this.preferRobotLibraries(classes);
    }

    private similarClassNames(className: string): string[] {
        const lower = className.toLowerCase();
        const similar = this.classes.filter(indexed => indexed.name !== className
            && (indexed.name.toLowerCase().includes(lower) || (indexed.name.length >= 3 && lower.includes(indexed.name.toLowerCase()))));
        return this.preferRobotLibraries(similar)
            .slice(0, MAX_OTHER_CLASSES)
            .map(indexed => qualified(indexed.packageName, indexed.name));
    }

    private async addClasses(classes: IndexedClass[], memberName: string | undefined, withOverview: boolean, result: ApiSearchResult): Promise<void> {
        const maxClasses = this.options.maxClasses ?? DEFAULT_MAX_CLASSES;
        result.totalClasses = classes.length;
        result.truncated = result.truncated || classes.length > maxClasses;
        result.otherClasses = classes.slice(maxClasses, maxClasses + MAX_OTHER_CLASSES).map(indexed => qualified(indexed.packageName, indexed.name));
        const withMember: ApiClassMatch[] = [];
        const withoutMember: ApiClassMatch[] = [];
        for (const indexed of classes.slice(0, maxClasses)) {
            throwIfAborted(this.options.signal);
            if (memberName) {
                const match = await this.classWithMember(indexed, memberName);
                (match.memberFound ? withMember : withoutMember).push(match);
            } else {
                const loaded = await this.load(indexed);
                const match = this.describe(loaded);
                match.overview = withOverview ? this.overview(loaded) : [];
                withMember.push(match);
            }
        }
        // Two classes can share a name (Units in wpimath and wpiunits): the one that has the member goes first.
        result.classes.push(...withMember, ...withoutMember);
    }

    /** `memberFallback` is off when the caller has already searched members for this name. */
    async searchClass(parsed: ParsedApiQuery, result: ApiSearchResult, memberFallback = true): Promise<void> {
        const className = parsed.className as string;
        // Only the exact name (or the same name in another case) counts as "the class"; anything else is a suggestion.
        let found = this.bestClasses(className, parsed.packageName, 1);
        if (found.length === 0 && parsed.packageName !== undefined) {
            found = this.bestClasses(className, undefined, 1);
            if (found.length > 0) {
                result.notes.push(`There is no ${className} in package ${parsed.packageName} in this WPILib version. Showing ${className} from the package it is in now.`);
            }
        }
        if (found.length > 0) {
            await this.addClasses(found, parsed.memberName, true, result);
            if (!parsed.memberName) {
                const shown = new Set(found.map(indexed => qualified(indexed.packageName, indexed.name)));
                result.similarClasses = this.similarClassNames(className).filter(name => !shown.has(name));
            }
            return;
        }
        const missing = `No class named "${className}" in this WPILib version. It may have been renamed or removed.`;
        if (parsed.memberName) {
            result.similarClasses = this.similarClassNames(className);
            const foundMember = await this.searchMember(parsed.memberName, result);
            result.notes.push(missing, foundMember
                ? `Classes that do have a member named "${parsed.memberName}":`
                : `No other class has a public member named "${parsed.memberName}" either.`);
            return;
        }
        // Maybe a nested type or constant, e.g. `Alliance` for `DriverStation.Alliance`.
        if (memberFallback && await this.searchMember(className, result)) {
            result.notes.push(`"${className}" is not a top-level class. It is declared inside:`);
            return;
        }
        const close = this.bestClasses(className, undefined, 3);
        result.notes.push(close.length > 0 ? `${missing} Closest class names:` : missing);
        await this.addClasses(close, undefined, false, result);
    }

    /**
     * Finds a member by name in every class and returns whether any was found.
     * Robot libraries are read first; build tooling and third-party jars only if those have nothing.
     */
    async searchMember(memberName: string, result: ApiSearchResult): Promise<boolean> {
        const maxClasses = this.options.maxClasses ?? DEFAULT_MAX_CLASSES;
        const mention = new RegExp(`(^|[^\\w$])${memberName.replace(/\$/g, '\\$')}([^\\w$]|$)`, 'i');
        const hits: Array<{ loaded: LoadedClass; tier: number; members: ApiMemberMatch[] }> = [];
        const seen = new Set<string>();
        for (const ranks of [[0, 1], [2]]) {
            for (const index of this.indexes.filter(candidate => ranks.includes(candidate.jar.rank) && candidate.javaEntries.length > 0)) {
                throwIfAborted(this.options.signal);
                const sources = await readJarEntries(index.jar.path, index.javaEntries, '*.java', this.options.signal, this.options.env);
                if (!sources) {
                    result.notes.push(`Could not read ${path.basename(index.jar.path)} in one pass, so it was not searched for members.`);
                    continue;
                }
                for (const indexed of index.classes) {
                    const text = sources.get(indexed.entry);
                    const key = qualified(indexed.packageName, indexed.name);
                    if (text === undefined || seen.has(key) || !mention.test(text)) {
                        continue;
                    }
                    const loaded = this.toLoaded(indexed, scanJavaSource(text));
                    const match = this.matchingMembers(loaded, memberName, 1);
                    if (match.members.length > 0) {
                        seen.add(key);
                        hits.push({ loaded, tier: match.tier, members: match.members });
                    }
                }
            }
            if (hits.length > 0) {
                break;
            }
        }
        // A documented member is usually the original declaration; undocumented ones tend to be overrides of it.
        const undocumented = (members: ApiMemberMatch[]): number => Number(members.every(member => !member.doc));
        hits.sort((a, b) => a.tier - b.tier || undocumented(a.members) - undocumented(b.members) || this.compare(a.loaded.indexed, b.loaded.indexed));
        result.totalClasses = hits.length;
        result.truncated = result.truncated || hits.length > maxClasses;
        result.otherClasses = hits.slice(maxClasses, maxClasses + MAX_OTHER_CLASSES).map(hit => hit.loaded.qualifiedName);
        for (const hit of hits.slice(0, maxClasses)) {
            const match = this.describe(hit.loaded);
            match.members = hit.members;
            result.classes.push(match);
        }
        return hits.length > 0;
    }

    /** Lists the classes of a package (and of its sub-packages when the package itself has none). */
    searchPackage(packageName: string, result: ApiSearchResult): boolean {
        const byPackage = new Map<string, string[]>();
        for (const indexed of this.classes) {
            if (indexed.packageName === packageName || indexed.packageName.startsWith(`${packageName}.`)) {
                const names = byPackage.get(indexed.packageName) ?? [];
                names.push(indexed.name);
                byPackage.set(indexed.packageName, names);
            }
        }
        const packages = [...byPackage.keys()].sort((a, b) => a.length - b.length || a.localeCompare(b));
        for (const name of packages.slice(0, MAX_PACKAGES)) {
            const classNames = (byPackage.get(name) as string[]).sort();
            result.packages.push({ packageName: name, classNames: classNames.slice(0, MAX_PACKAGE_CLASSES) });
            result.truncated = result.truncated || classNames.length > MAX_PACKAGE_CLASSES;
        }
        if (packages.length > MAX_PACKAGES) {
            result.truncated = true;
            result.notes.push(`${packages.length - MAX_PACKAGES} more sub-packages not shown: ${packages.slice(MAX_PACKAGES, MAX_PACKAGES + 12).join(', ')}`);
        }
        return packages.length > 0;
    }
}

/**
 * Looks a class or member up in the `*-sources.jar` files of a WPILib install (`<installPath>/maven`).
 * Throws only for environment problems (no `unzip`, cancelled); "nothing found" is a normal result with notes.
 */
export async function searchWpilibApi(installPath: string, query: string, options: ApiSearchOptions = {}): Promise<ApiSearchResult> {
    const result: ApiSearchResult = { query: query.trim(), classes: [], totalClasses: 0, otherClasses: [], similarClasses: [], packages: [], notes: [], truncated: false };
    const parsed = parseApiQuery(query);
    if (!parsed) {
        result.notes.push('Could not read the query. Use a class name (PIDController), a class and member (PIDController.calculate) or a member name (setSetpoint).');
        return result;
    }
    const mavenRoot = path.join(installPath, 'maven');
    const indexes = await loadSourceIndex(mavenRoot, options.env);
    if (indexes.every(index => index.classes.length === 0)) {
        result.notes.push(`No Java sources jars were found under ${mavenRoot}.`);
        return result;
    }
    const search = new ApiSearch(indexes, options);
    if (parsed.className) {
        await search.searchClass(parsed, result);
    } else if (parsed.memberName) {
        // A single lower-case word is usually a method or field, but may be a class typed in lower case.
        if (!await search.searchMember(parsed.memberName, result)) {
            await search.searchClass({ className: parsed.memberName }, result, false);
            if (result.classes.length === 0) {
                result.notes = [`Nothing named "${parsed.memberName}" (class, method or field) in this WPILib version.`];
            }
        }
    } else if (parsed.packageName && !search.searchPackage(parsed.packageName, result)) {
        // Not a package: treat `motor.set` style input as a member name.
        const lastSegment = parsed.packageName.split('.').pop() as string;
        const found = await search.searchMember(lastSegment, result);
        result.notes.push(`No package "${parsed.packageName}" in this WPILib version.${found ? ` Classes with a member named "${lastSegment}":` : ''}`);
    }
    return result;
}
