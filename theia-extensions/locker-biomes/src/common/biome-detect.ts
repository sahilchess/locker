// SPDX-License-Identifier: MIT

import { BIOME_LIMITS, BiomeManifest } from './biome-manifest.js';

export interface BiomeMatch {
    /** Id of the biome whose `detect` list matched. */
    id: string;
    /** The shallowest path that matched, relative to the scanned folder, with `/` between folders. */
    matchedPath: string;
    /** Number of names in `matchedPath`: 1 for something directly in the scanned folder, 2 for one folder down. */
    depth: number;
}

const GLOBSTAR = '**';

/** Length in UTF-16 units of the character that starts at `index`: 2 for most emoji, otherwise 1. */
function characterLength(text: string, index: number): number {
    return (text.codePointAt(index) ?? 0) > 0xffff ? 2 : 1;
}

/**
 * Matches one name of a path against one name of a pattern. Both are walked once; on a mismatch the walk goes back
 * only to the most recent `*`, which then takes one more UTF-16 unit. An earlier `*` never has to be revisited, so the
 * work is at most pattern length times name length, whatever the pattern looks like.
 */
function matchesName(pattern: string, name: string): boolean {
    let p = 0;
    let n = 0;
    // Where to resume after a mismatch: the pattern position after the most recent `*`, and where in `name` that `*` ends.
    let afterStar = -1;
    let starEnd = 0;
    while (n < name.length) {
        const symbol = p < pattern.length ? pattern[p] : undefined;
        if (symbol === '*') {
            afterStar = ++p;
            starEnd = n;
        } else if (symbol === '?') {
            p++;
            n += characterLength(name, n);
        } else if (symbol === name[n]) {
            p++;
            n++;
        } else if (afterStar >= 0) {
            n = ++starEnd;
            p = afterStar;
        } else {
            return false;
        }
    }
    while (pattern[p] === '*') {
        p++;
    }
    return p === pattern.length;
}

/** The same walk one level up: names in place of characters, and `**` in place of `*`. */
function matchesNames(pattern: readonly string[], names: readonly string[]): boolean {
    let p = 0;
    let n = 0;
    let afterGlobstar = -1;
    let globstarEnd = 0;
    while (n < names.length) {
        if (p < pattern.length && pattern[p] === GLOBSTAR) {
            afterGlobstar = ++p;
            globstarEnd = n;
        } else if (p < pattern.length && matchesName(pattern[p], names[n])) {
            p++;
            n++;
        } else if (afterGlobstar >= 0) {
            n = ++globstarEnd;
            p = afterGlobstar;
        } else {
            return false;
        }
    }
    while (pattern[p] === GLOBSTAR) {
        p++;
    }
    return p === pattern.length;
}

/** Splits a pattern into names. `undefined` for a pattern that can never match: empty, or longer than a manifest may hold. */
function splitPattern(pattern: string): string[] | undefined {
    if (typeof pattern !== 'string' || pattern.length === 0 || pattern.length > BIOME_LIMITS.detectPatternMaxLength) {
        return undefined;
    }
    return pattern.split('/');
}

/**
 * Splits a path into names. Empty for something that is not a clean path inside the folder: not text, empty, or with
 * an empty name in it, which is what a `/` at the start, at the end or twice in a row gives.
 */
function splitPath(relativePath: string): string[] {
    const names = typeof relativePath === 'string' ? relativePath.split('/') : [];
    return names.includes('') ? [] : names;
}

/**
 * Tells whether a `detect` pattern matches a path. Both are relative, with `/` between names, and the pattern has to
 * match the whole path.
 * - `*` is any run of characters inside one name, also none: `*.godot` matches `project.godot`.
 * - `?` is exactly one character inside one name: `v?.cfg` matches `v1.cfg`.
 * - `**` as a whole name is any number of folders, also none: `src/**` matches `src` and everything below it, and a
 *   pattern that starts with `**` and a slash finds its target at any depth. Inside a name, `**` means the same as `*`.
 * - Everything else stands for itself, dots included, and upper and lower case are different.
 *
 * Neither `*` nor `?` ever matches a `/`, and there is no way to escape a wildcard.
 *
 * This is a small matcher and not a regular expression, so no pattern can make it slow: the work is bounded by
 * pattern length times path length, and a pattern longer than a manifest may hold (`BIOME_LIMITS.detectPatternMaxLength`)
 * never matches. An empty pattern never matches. Neither does a path that is empty, starts or ends with `/`, or has
 * two `/` in a row: a wildcard is never matched against an empty name.
 */
export function matchesDetectPattern(pattern: string, relativePath: string): boolean {
    const names = splitPattern(pattern);
    const pathNames = splitPath(relativePath);
    return names !== undefined && pathNames.length > 0 && matchesNames(names, pathNames);
}

/**
 * Finds the biomes whose `detect` patterns match one of the paths, best first: a match on a shallower path beats a
 * deeper one, and biomes that tie stay in the order of `manifests`. Each biome is listed once, with the shallowest
 * path that matched (the first one in `relativePaths` when several are equally shallow). A biome with an empty
 * `detect` list never matches.
 *
 * Paths are what `scanWorkspace` returns: relative to the opened folder, `/` between names, no `/` at the end. A path
 * of any other form is skipped.
 */
export function detectBiomes(manifests: readonly BiomeManifest[], relativePaths: readonly string[]): BiomeMatch[] {
    const patternsOf = manifests.map(manifest => manifest.detect.map(splitPattern).filter((names): names is string[] => names !== undefined));
    if (patternsOf.every(patterns => patterns.length === 0)) {
        return [];
    }
    const candidates = relativePaths.map(splitPath);
    const matches: BiomeMatch[] = [];
    manifests.forEach((manifest, manifestIndex) => {
        const patterns = patternsOf[manifestIndex];
        let best: BiomeMatch | undefined;
        for (let index = 0; index < candidates.length && patterns.length > 0; index++) {
            const names = candidates[index];
            // Only a path that is shallower than the best so far can change the result.
            if (names.length === 0 || (best && names.length >= best.depth)) {
                continue;
            }
            if (patterns.some(pattern => matchesNames(pattern, names))) {
                best = { id: manifest.id, matchedPath: relativePaths[index], depth: names.length };
                if (best.depth === 1) {
                    break;
                }
            }
        }
        if (best) {
            matches.push(best);
        }
    });
    // Array.prototype.sort is stable, so biomes with the same depth keep their manifest order.
    return matches.sort((a, b) => a.depth - b.depth);
}
