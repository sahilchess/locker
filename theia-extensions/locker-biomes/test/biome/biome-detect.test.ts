// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectBiomes, matchesDetectPattern } from '../../src/common/biome-detect.js';
import { BIOME_LIMITS, BiomeManifest } from '../../src/common/biome-manifest.js';
import { parseBiomeManifest } from '../../src/common/biome-validate.js';
import { expectOk } from './helpers.js';

function matches(pattern: string, ...paths: string[]): void {
    for (const path of paths) {
        assert.equal(matchesDetectPattern(pattern, path), true, `${JSON.stringify(pattern)} should match ${JSON.stringify(path)}`);
    }
}

function rejects(pattern: string, ...paths: string[]): void {
    for (const path of paths) {
        assert.equal(matchesDetectPattern(pattern, path), false, `${JSON.stringify(pattern)} should not match ${JSON.stringify(path)}`);
    }
}

function biome(id: string, detect: string[]): BiomeManifest {
    return expectOk(parseBiomeManifest({ id, name: id.toUpperCase(), color: '#000', detect })).value;
}

test('a pattern without wildcards matches exactly that path', () => {
    matches('project.godot', 'project.godot');
    matches('.wpilib/wpilib_preferences.json', '.wpilib/wpilib_preferences.json');
    matches('a/b/c', 'a/b/c');
    // The whole path, not a part of it.
    rejects('project.godot', 'my-project.godot', 'project.godot.bak', 'game/project.godot', 'project.godot/x', 'project', '.godot');
    rejects('a/b', 'a', 'b', 'a/b/c', 'x/a/b', 'ab', 'a/bc', 'aa/b');
    // Upper and lower case are different.
    rejects('project.godot', 'Project.godot', 'PROJECT.GODOT', 'project.Godot');
    rejects('Makefile', 'makefile');
});

test('a dot is a dot, and nothing else is special either', () => {
    rejects('project.godot', 'projectXgodot', 'project/godot', 'projectgodot');
    rejects('a.b', 'aab', 'a-b', 'ab');
    rejects('.wpilib/x', 'awpilib/x', 'wpilib/x');
    matches('a.*', 'a.', 'a.txt', 'a.b.c');
    rejects('a.*', 'ab', 'abc', 'a');
    // None of these are wildcards here, whatever they mean in a regular expression or in a shell.
    for (const literal of ['a+b', '(x)', '[ab]', 'a|b', '^a$', 'a{1,2}', '\\d', 'a\\b', '!a', 'a b', '$', '.+', '[a-z]+', '(a|b)*c', 'ünï/東京']) {
        matches(literal, literal);
    }
    rejects('a+b', 'aab', 'ab', 'aaab');
    rejects('(x)', 'x');
    rejects('[ab]', 'a', 'b');
    rejects('a|b', 'a', 'b');
    rejects('^a$', 'a');
    rejects('a{1,2}', 'a', 'aa');
    rejects('\\d', '5', 'd');
    rejects('.+', 'abc');
    rejects('[a-z]+', 'abc');
    // A backslash is an ordinary character, never a separator.
    rejects('a/b', 'a\\b');
    rejects('a\\b', 'a/b');
});

test('* is any run of characters inside one name', () => {
    matches('*.godot', 'project.godot', '.godot', 'a.b.godot');
    rejects('*.godot', 'game/project.godot', 'project.godo', 'project.godot2', 'godot');
    matches('*', 'a', 'project.godot', '.hidden', '*');
    rejects('*', 'a/b');
    matches('a*', 'a', 'ab', 'abc');
    rejects('a*', 'ba', 'b', 'a/b');
    matches('*a', 'a', 'ba', 'bba');
    matches('*a*', 'a', 'banana', 'xa', 'ax');
    rejects('*a*', 'b', 'xyz');
    matches('a*b*c', 'abc', 'aXbYc', 'abbbc', 'abcabc', 'a.b.c');
    rejects('a*b*c', 'acb', 'ab', 'bc', 'abcd', 'a/b/c');
    matches('*/project.godot', 'game/project.godot', '.hidden/project.godot');
    rejects('*/project.godot', 'project.godot', 'a/b/project.godot', 'a/project.godot/x');
    matches('*/*', 'a/b', '.a/.b');
    rejects('*/*', 'a', 'a/b/c');
    matches('*/.wpilib/wpilib_preferences.json', 'robot/.wpilib/wpilib_preferences.json');
    rejects('*/.wpilib/wpilib_preferences.json', '.wpilib/wpilib_preferences.json', 'a/b/.wpilib/wpilib_preferences.json');
    matches('src/*.java', 'src/Robot.java', 'src/.java');
    rejects('src/*.java', 'src/first/Robot.java', 'Robot.java');
});

test('? is exactly one character inside one name', () => {
    matches('v?.cfg', 'v1.cfg', 'vX.cfg', 'v..cfg');
    rejects('v?.cfg', 'v.cfg', 'v12.cfg', 'v/.cfg');
    matches('?', 'a', '.', '?');
    rejects('?', 'ab', 'a/b');
    matches('??', 'ab');
    rejects('??', 'a', 'abc');
    rejects('a?b', 'a/b', 'ab', 'axxb');
    matches('a?b', 'axb', 'a.b');
    matches('?*', 'a', 'abc');
    matches('*?', 'a', 'abc');
    matches('*?*', 'a', 'abc');
    rejects('*?*', 'a/b');
    // One emoji is one character, although it is two UTF-16 units.
    matches('?', '🤖');
    rejects('??', '🤖');
    matches('??', '🤖🤖', 'a🤖', '🤖a');
    matches('a?c', 'a🤖c');
    matches('*?', '🤖', 'x🤖');
    rejects('*??', '🤖');
    matches('*?c', 'ab🤖c');
});

test('** at the start is any number of folders, also none', () => {
    matches('**/project.godot', 'project.godot', 'game/project.godot', 'a/b/c/project.godot', '.hidden/x/project.godot');
    rejects('**/project.godot', 'xproject.godot', 'game/project.godot/x', 'game/Project.godot', 'game/project.godot.bak', 'project.godot/');
    matches('**/*.csproj', 'Game.csproj', 'a/b/Game.csproj');
    rejects('**/*.csproj', 'a/b/Game.sln');
    matches('**/.wpilib/wpilib_preferences.json', '.wpilib/wpilib_preferences.json', 'a/b/.wpilib/wpilib_preferences.json');
});

test('** in the middle is any number of folders, also none', () => {
    matches('src/**/Robot.java', 'src/Robot.java', 'src/main/Robot.java', 'src/main/java/first/robot/Robot.java');
    rejects('src/**/Robot.java', 'Robot.java', 'lib/main/Robot.java', 'src/main/Robot.javax', 'src/Robot.java/x', 'srcx/Robot.java', 'src/main/robot.java');
    matches('a/**/b/**/c', 'a/b/c', 'a/x/b/y/z/c', 'a/b/b/c/c');
    rejects('a/**/b/**/c', 'a/c', 'a/b', 'b/c', 'a/x/c/y/b');
    matches('a/**/**/b', 'a/b', 'a/x/b', 'a/x/y/b');
});

test('** at the end is the folder itself and everything below it', () => {
    matches('src/**', 'src', 'src/a', 'src/a/b/c', 'src/.hidden');
    rejects('src/**', 'srcs', 'a/src', 'sr', 'lib/a');
    matches('**', 'a', 'a/b/c', '.hidden', 'project.godot');
    matches('**/**', 'a', 'a/b/c');
    matches('**/a/**', 'a', 'x/a', 'a/y', 'x/a/y/z');
    rejects('**/a/**', 'b', 'x/b/y', 'ab');
});

test('** inside a name means the same as *', () => {
    matches('a**b', 'ab', 'aXYb');
    rejects('a**b', 'a/b', 'a/x/b');
    matches('**.java', 'Robot.java', '.java');
    rejects('**.java', 'src/Robot.java');
    matches('***', 'abc');
    rejects('***', 'a/b');
    matches('src/**x', 'src/x', 'src/abcx');
    rejects('src/**x', 'src/a/x');
});

test('an empty pattern or path never matches', () => {
    rejects('', '', 'a', 'a/b');
    rejects('a', '');
    rejects('*', '');
    rejects('**', '');
    rejects('?', '');
});

test('a path with a slash too many never matches: nothing is tidied, and no wildcard takes an empty name', () => {
    rejects('src', 'src/', '/src', './src');
    rejects('src/a', 'src//a', 'src/./a');
    // A folder is listed without a slash at the end; with one it is not found, by any pattern.
    rejects('*', '/', 'src/', '/src');
    rejects('*/*', 'src/', '/src', '/');
    rejects('*/*/*', 'a//b', '/a/b', 'a/b/', '//');
    rejects('**', '/', 'src/', '/src', 'a//b', '/a/b/c');
    rejects('**/a', '/a', 'x//a', 'a/');
    rejects('src/**', 'src/', 'src//a', '/src/a');
    rejects('**/project.godot', '/home/someone/game/project.godot', 'game//project.godot', 'project.godot/');
    matches('**/project.godot', 'home/someone/game/project.godot');
    // The same in a pattern: a name that is empty matches no name, so such a pattern matches nothing at all.
    rejects('src/', 'src', 'src/', 'src/a');
    rejects('/src', 'src', '/src');
    rejects('a//b', 'a/b', 'a//b', 'a/x/b');
    rejects('/', '/', 'a', '');
});

test('a pattern longer than a manifest may hold never matches', () => {
    const atLimit = 'a'.repeat(BIOME_LIMITS.detectPatternMaxLength);
    matches(atLimit, atLimit);
    rejects(atLimit + 'a', atLimit + 'a');
    rejects('*'.repeat(BIOME_LIMITS.detectPatternMaxLength + 1), 'a');
});

test('anything that is not text matches nothing and throws nothing', () => {
    for (const odd of [undefined, JSON.parse('null'), 5, ['a'], { a: 1 }] as unknown[]) {
        assert.equal(matchesDetectPattern(odd as string, 'a'), false);
        assert.equal(matchesDetectPattern('a', odd as string), false);
        assert.equal(matchesDetectPattern('*', odd as string), false);
    }
});

/**
 * A plain recursive matcher: obviously right, and hopeless on long input. Only for checking the real one. It works on
 * lists of whole characters, so an emoji is one item however many UTF-16 units it takes.
 */
function referenceName(pattern: string[], name: string[]): boolean {
    if (pattern.length === 0) {
        return name.length === 0;
    }
    if (pattern[0] === '*') {
        // The star takes nothing, or it takes one character and stays.
        return referenceName(pattern.slice(1), name) || (name.length > 0 && referenceName(pattern, name.slice(1)));
    }
    return name.length > 0 && (pattern[0] === '?' || pattern[0] === name[0]) && referenceName(pattern.slice(1), name.slice(1));
}

function referenceNames(pattern: string[], names: string[]): boolean {
    if (pattern.length === 0) {
        return names.length === 0;
    }
    if (pattern[0] === '**') {
        return referenceNames(pattern.slice(1), names) || (names.length > 0 && referenceNames(pattern, names.slice(1)));
    }
    return names.length > 0 && referenceName(Array.from(pattern[0]), Array.from(names[0])) && referenceNames(pattern.slice(1), names.slice(1));
}

function reference(pattern: string, path: string): boolean {
    const names = path.split('/');
    return pattern !== '' && !names.includes('') && referenceNames(pattern.split('/'), names);
}

/** A small seeded generator (mulberry32), so a failure can be reproduced. */
function randomNumbers(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

test('agrees with a plain recursive matcher on 60000 random patterns and paths', () => {
    const next = randomNumbers(20261219);
    const pick = (choices: string[]): string => choices[Math.floor(next() * choices.length)];
    const build = (choices: string[], maxParts: number): string => {
        let text = '';
        for (let parts = 1 + Math.floor(next() * maxParts); parts > 0; parts--) {
            text += pick(choices);
        }
        return text;
    };
    const joined = (name: () => string): string => Array.from({ length: 1 + Math.floor(next() * 4) }, name).join('/');
    const cleanPath = (): string => joined(() => build(['a', 'b', 'ab', '.', '🤖'], 3));
    const cleanPattern = (): string => joined(() => (next() < 0.25 ? '**' : build(['a', 'b', 'ab', '.', '🤖', '*', '*', '?', '?', '**'], 3)));
    let matched = 0;
    let unclean = 0;
    for (let round = 0; round < 60_000; round++) {
        // Some patterns and paths are put together blindly, which gives slashes at the ends and doubled ones.
        const pattern = round % 4 === 1 ? build(['a', 'b', 'ab', '.', '🤖', '*', '*', '?', '?', '/', '/', '**', '**/', '/**'], 7) : cleanPattern();
        const path = round % 8 === 0 ? build(['a', 'b', 'ab', '.', '🤖', '/', '/'], 7) : cleanPath();
        const expected = reference(pattern, path);
        assert.equal(matchesDetectPattern(pattern, path), expected, `${JSON.stringify(pattern)} against ${JSON.stringify(path)}`);
        matched += expected ? 1 : 0;
        unclean += path.split('/').includes('') ? 1 : 0;
    }
    // Enough of every case for the comparison to mean something.
    assert.ok(matched > 3000 && matched < 57_000, `${matched} of 60000 matched`);
    assert.ok(unclean > 1000 && unclean < 7500, `${unclean} of 60000 paths were not clean`);
});

const BUDGET_MS = 2000;

/** Checks the answer and that it came quickly. A matcher that can blow up needs longer than the age of the universe for these. */
function quick(pattern: string, path: string, expected: boolean): void {
    const start = performance.now();
    const result = matchesDetectPattern(pattern, path);
    const elapsed = performance.now() - start;
    assert.equal(result, expected, `${pattern.slice(0, 40)}... against ${path.slice(0, 40)}...`);
    assert.ok(elapsed < BUDGET_MS, `${pattern.slice(0, 40)}... took ${Math.round(elapsed)} ms`);
}

test('hostile patterns and paths are answered quickly', () => {
    const longName = 'a'.repeat(100_000);
    // Many stars that can each stop anywhere: exponential for a backtracking matcher.
    const stars = '*a'.repeat(59) + '*b';
    assert.equal(stars.length, BIOME_LIMITS.detectPatternMaxLength);
    quick(stars, longName, false);
    quick('*a'.repeat(59) + '*', longName, true);
    quick('a*'.repeat(59) + 'a', longName, true);
    // The worst case of this matcher: a long tail that almost matches at every position.
    quick('*' + 'a'.repeat(118) + 'b', longName, false);
    quick('?'.repeat(60) + '*'.repeat(59) + 'b', longName, false);
    quick('*?'.repeat(60), longName, true);

    // The same one level up: many ** that can each take any number of folders.
    const deep = 'a/'.repeat(30_000) + 'c';
    quick('**/'.repeat(39) + 'b', deep, false);
    quick('**/'.repeat(39) + 'c', deep, true);
    quick('**/' + 'a/'.repeat(57) + 'b', 'a/'.repeat(20_000) + 'a', false);
    // Both at once.
    const both = new Array<string>(8).fill('**/*a*a*a*a*b').join('/');
    assert.ok(both.length <= BIOME_LIMITS.detectPatternMaxLength);
    quick(both, new Array<string>(2000).fill('a'.repeat(50)).join('/'), false);
    quick(both, new Array<string>(2000).fill('a'.repeat(49) + 'b').join('/'), true);

    // Far over the length limit: refused without looking at the path.
    quick('*a'.repeat(50_000) + '*b', longName, false);
    quick('**/'.repeat(50_000) + 'b', deep, false);
    // A huge path costs one pass.
    quick('x', 'a/'.repeat(500_000) + 'a', false);
    quick('**/x', 'a/'.repeat(500_000) + 'x', true);
});

test('detectBiomes ranks a match on a shallower path first', () => {
    const frc = biome('frc', ['.wpilib/wpilib_preferences.json', '*/.wpilib/wpilib_preferences.json']);
    const godot = biome('godot', ['project.godot', '*/project.godot']);
    const paths = ['README.md', 'robot', 'project.godot', 'robot/.wpilib', 'robot/.wpilib/wpilib_preferences.json'];
    const expected = [
        { id: 'godot', matchedPath: 'project.godot', depth: 1 },
        { id: 'frc', matchedPath: 'robot/.wpilib/wpilib_preferences.json', depth: 3 }
    ];
    assert.deepEqual(detectBiomes([frc, godot], paths), expected);
    assert.deepEqual(detectBiomes([godot, frc], paths), expected);
    // The order of the paths does not matter.
    assert.deepEqual(detectBiomes([frc, godot], [...paths].reverse()), expected);
});

test('detectBiomes keeps manifest order between biomes that match at the same depth', () => {
    const first = biome('first', ['one.txt']);
    const second = biome('second', ['two.txt']);
    const third = biome('third', ['*/three.txt']);
    const paths = ['two.txt', 'one.txt', 'sub/three.txt'];
    assert.deepEqual(detectBiomes([first, second, third], paths).map(match => match.id), ['first', 'second', 'third']);
    assert.deepEqual(detectBiomes([second, first, third], paths).map(match => match.id), ['second', 'first', 'third']);
    assert.deepEqual(detectBiomes([third, second, first], paths).map(match => match.id), ['second', 'first', 'third']);
    // A marker inside a folder is one level deeper than a marker next to it, wherever the project itself is.
    const frc = biome('frc', ['.wpilib/wpilib_preferences.json']);
    const godot = biome('godot', ['*/project.godot']);
    assert.deepEqual(detectBiomes([frc, godot], ['game/project.godot', '.wpilib/wpilib_preferences.json']), [
        { id: 'frc', matchedPath: '.wpilib/wpilib_preferences.json', depth: 2 },
        { id: 'godot', matchedPath: 'game/project.godot', depth: 2 }
    ]);
});

test('detectBiomes reports each biome once, with its shallowest match', () => {
    const godot = biome('godot', ['**/project.godot']);
    assert.deepEqual(detectBiomes([godot], ['a/b/project.godot', 'c/project.godot', 'a/project.godot', 'a/b/c/project.godot']),
        [{ id: 'godot', matchedPath: 'c/project.godot', depth: 2 }]);
    assert.deepEqual(detectBiomes([godot], ['a/b/project.godot', 'c/project.godot', 'project.godot']),
        [{ id: 'godot', matchedPath: 'project.godot', depth: 1 }]);
    // Any pattern of the list may match, and their order makes no difference.
    const paths = ['x/deep/marker.b', 'x/marker.a'];
    assert.deepEqual(detectBiomes([biome('multi', ['*/*/marker.b', '*/marker.a'])], paths), [{ id: 'multi', matchedPath: 'x/marker.a', depth: 2 }]);
    assert.deepEqual(detectBiomes([biome('multi', ['*/marker.a', '*/*/marker.b'])], paths), [{ id: 'multi', matchedPath: 'x/marker.a', depth: 2 }]);
});

test('a biome with an empty detect list never matches', () => {
    const general = biome('general', []);
    const godot = biome('godot', ['project.godot']);
    assert.deepEqual(detectBiomes([general], ['project.godot', 'README.md', 'a/b']), []);
    assert.deepEqual(detectBiomes([general, godot], ['project.godot']), [{ id: 'godot', matchedPath: 'project.godot', depth: 1 }]);
    assert.deepEqual(detectBiomes([general, godot], ['README.md']), []);
});

test('detectBiomes with nothing to look at or nothing to look for', () => {
    const godot = biome('godot', ['project.godot']);
    assert.deepEqual(detectBiomes([], ['project.godot']), []);
    assert.deepEqual(detectBiomes([godot], []), []);
    assert.deepEqual(detectBiomes([], []), []);
    // Odd entries in the path list are skipped, not matched and not fatal.
    assert.deepEqual(detectBiomes([biome('any', ['**'])], ['', undefined as unknown as string, '/', 'x/', '/x', 'a/b', 'c']), [{ id: 'any', matchedPath: 'c', depth: 1 }]);
    assert.deepEqual(detectBiomes([biome('any', ['**', '*', '*/*'])], ['', 'x/', '/x', 'a//b']), []);
});

test('detectBiomes does not change what it is given', () => {
    const manifests = [biome('godot', ['*/project.godot']), biome('frc', ['.wpilib/wpilib_preferences.json'])];
    const paths = ['game/project.godot', '.wpilib/wpilib_preferences.json'];
    const before = structuredClone({ manifests, paths });
    Object.freeze(manifests);
    Object.freeze(paths);
    detectBiomes(manifests, paths);
    assert.deepEqual({ manifests, paths }, before);
});
