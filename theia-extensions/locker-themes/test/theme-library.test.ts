// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exportTheme, slugify } from '../src/common/theme-io.js';
import {
    CHROME_FONT_SIZE, chromeFontSize, CUSTOM_THEMES_PREFERENCE, customThemeId, fallbackThemeId, fromWorkbenchThemeId, isCustomThemeId, MATCH_BIOME_PREFERENCE,
    readStoredThemes, toWorkbenchThemeId, uniqueThemeName
} from '../src/common/theme-library.js';
import { BUILTIN_THEME_IDS, BUILTIN_THEMES, isBuiltinThemeId } from '../src/common/theme-presets.js';
import { THEME_LIMITS } from '../src/common/theme-types.js';
import { parseTheme } from '../src/common/theme-validate.js';

test('setting names are stable: other packages and settings files depend on them', () => {
    assert.equal(CUSTOM_THEMES_PREFERENCE, 'locker.themes.custom');
    assert.equal(MATCH_BIOME_PREFERENCE, 'locker.themes.matchBiome');
});

test('workbench ids: locker-<id> and back', () => {
    for (const id of [...BUILTIN_THEME_IDS, 'custom-my-theme', 'custom-a-2']) {
        const workbenchId = toWorkbenchThemeId(id);
        assert.equal(workbenchId, 'locker-' + id);
        assert.equal(fromWorkbenchThemeId(workbenchId), id);
        // Monaco only accepts letters, digits and dashes in a theme name.
        assert.match(workbenchId, /^[a-z0-9-]+$/);
    }
    assert.equal(toWorkbenchThemeId('midnight-lab'), 'locker-midnight-lab');
    for (const other of ['dark', 'light', 'hc-theia', 'Locker-paper', 'locker', 'locker-', '', ' locker-paper', undefined, 7, {}, ['locker-paper']]) {
        assert.equal(fromWorkbenchThemeId(other), undefined, String(other));
    }
});

test('custom ids: custom-<slug>, never a built-in id, numbered when taken', () => {
    const taken = new Set<string>();
    assert.equal(customThemeId('My Theme', taken), 'custom-my-theme');
    taken.add('custom-my-theme');
    assert.equal(customThemeId('my-theme', taken), 'custom-my-theme-2');
    taken.add('custom-my-theme-2');
    assert.equal(customThemeId('My  Theme!', taken), 'custom-my-theme-3');
    // A name that slugs to an already numbered id still gets a free one.
    assert.equal(customThemeId('My Theme 2', taken), 'custom-my-theme-2-2');
    assert.equal(customThemeId('???', new Set()), 'custom-theme');
    assert.equal(customThemeId('日本語', new Set(['custom-theme'])), 'custom-theme-2');

    for (const id of BUILTIN_THEME_IDS) {
        const custom = customThemeId(BUILTIN_THEMES[id].name, new Set());
        assert.equal(custom, 'custom-' + id);
        assert.equal(isBuiltinThemeId(custom), false);
        assert.equal(isCustomThemeId(custom), true);
        assert.equal(isCustomThemeId(id), false);
    }
    const long = customThemeId('x'.repeat(THEME_LIMITS.nameMaxLength), new Set());
    assert.equal(long, 'custom-' + slugify('x'.repeat(THEME_LIMITS.nameMaxLength)));
    assert.match(long, /^[a-z0-9-]+$/);
});

test('unique names: unchanged when free, numbered when taken', () => {
    assert.equal(uniqueThemeName('My theme', []), 'My theme');
    assert.equal(uniqueThemeName('  My theme  ', ['Other']), 'My theme');
    assert.equal(uniqueThemeName('My theme', ['My theme']), 'My theme (2)');
    assert.equal(uniqueThemeName('My theme', ['My theme', 'My theme (2)']), 'My theme (3)');
    assert.equal(uniqueThemeName('My theme', ['My theme', 'My theme (3)']), 'My theme (2)');
    // Names differing only in case or surrounding spaces are the same name to a person.
    assert.equal(uniqueThemeName('my THEME', ['My theme']), 'my THEME (2)');
    assert.equal(uniqueThemeName('My theme', [' my theme ']), 'My theme (2)');
    assert.equal(uniqueThemeName('Été', ['E\u0301te\u0301'.normalize('NFD')]), 'Été (2)');
    // Works with any iterable.
    assert.equal(uniqueThemeName('Paper', new Set(['Paper'])), 'Paper (2)');
});

test('unique names: a copy of a numbered copy continues the series', () => {
    assert.equal(uniqueThemeName('Paper (2)', ['Paper', 'Paper (2)']), 'Paper (3)');
    assert.equal(uniqueThemeName('Paper (2)', ['Paper (2)']), 'Paper (3)');
    assert.equal(uniqueThemeName('Paper (7)', ['Paper (7)']), 'Paper (2)');
    // Only a trailing number in brackets is a copy number.
    assert.equal(uniqueThemeName('Plan (b)', ['Plan (b)']), 'Plan (b) (2)');
    assert.equal(uniqueThemeName('(2)', ['(2)']), '(2) (2)');
    assert.equal(uniqueThemeName('2024 (final)', ['2024 (final)']), '2024 (final) (2)');
});

test('unique names: the result always fits the name limit and is accepted by the engine', () => {
    const max = THEME_LIMITS.nameMaxLength;
    const long = 'x'.repeat(max);
    const second = uniqueThemeName(long, [long]);
    assert.equal(second, 'x'.repeat(max - 4) + ' (2)');
    assert.equal(second.length, max);
    const taken = [long];
    for (let count = 2; count <= 12; count++) {
        const next = uniqueThemeName(long, taken);
        assert.ok(next.length <= max, next);
        assert.ok(!taken.includes(next), next);
        assert.ok(next.endsWith(` (${count})`), next);
        const parsed = parseTheme({ name: next, base: 'dark' });
        assert.ok(parsed.ok && parsed.theme.name === next, next);
        taken.push(next);
    }
    // Cutting never leaves a space before the bracket doubled or a name that trims to something else.
    const spaced = 'a'.repeat(max - 5) + ' bbbb';
    const cut = uniqueThemeName(spaced, [spaced]);
    assert.equal(cut, 'a'.repeat(max - 5) + ' (2)');
    assert.equal(cut, cut.trim());
});

test('stored themes: valid entries load with stable, unique ids in list order', () => {
    const stored = [
        JSON.parse(exportTheme(BUILTIN_THEMES.paper)),
        { name: 'My Theme', base: 'dark' },
        { name: 'my theme!', base: 'light', ui: { accent: '#F00' } },
        { name: 'Paper', base: 'light' }
    ];
    const first = readStoredThemes(stored);
    assert.deepEqual(first.problems, []);
    assert.deepEqual(first.themes.map(theme => theme.id), ['custom-paper', 'custom-my-theme', 'custom-my-theme-2', 'custom-paper-2']);
    assert.deepEqual(first.themes.map(theme => theme.index), [0, 1, 2, 3]);
    assert.deepEqual(first.themes[0].theme, BUILTIN_THEMES.paper);
    assert.equal(first.themes[2].theme.ui.accent, '#ff0000');
    // Same input, same ids: the current theme is remembered by id across restarts.
    assert.deepEqual(readStoredThemes(stored).themes.map(theme => theme.id), first.themes.map(theme => theme.id));
    // Nothing was written back into the setting's own objects.
    assert.deepEqual(stored[1], { name: 'My Theme', base: 'dark' });
    for (const { id, theme } of first.themes) {
        assert.equal(isCustomThemeId(id), true);
        assert.ok(parseTheme(theme).ok);
    }
});

test('stored themes: a frozen setting value can be read', () => {
    const frozen = Object.freeze([Object.freeze({ name: 'Frozen', base: 'dark', ui: Object.freeze({ accent: '#abc' }) })]);
    const result = readStoredThemes(frozen);
    assert.deepEqual(result.problems, []);
    assert.equal(result.themes[0].theme.ui.accent, '#aabbcc');
    assert.equal(Object.isFrozen(result.themes[0].theme), false);
});

test('stored themes: invalid entries are skipped and reported, the rest still load', () => {
    const result = readStoredThemes([
        { name: 'Good', base: 'dark' },
        { name: 'No base' },
        'not a theme',
        { name: 'Bad color', base: 'dark', ui: { accent: 'red; background: url(x)' } },
        // eslint-disable-next-line no-null/no-null
        null,
        { base: 'light' },
        { name: 'Also good', base: 'light' },
        { name: 'x'.repeat(200), base: 'dark' },
        { name: '  spaced \n out  ', base: 'nope' }
    ]);
    assert.deepEqual(result.themes.map(theme => [theme.index, theme.id]), [[0, 'custom-good'], [6, 'custom-also-good']]);
    assert.deepEqual(result.problems.map(problem => problem.index), [1, 2, 3, 4, 5, 7, 8]);
    assert.deepEqual(result.problems.map(problem => problem.label), [
        '"No base"', 'theme 3', '"Bad color"', 'theme 5', 'theme 6', '"' + 'x'.repeat(37) + '..."', '"spaced out"'
    ]);
    for (const problem of result.problems) {
        assert.ok(problem.errors.length > 0, problem.label);
        assert.ok(problem.label.length <= 42, problem.label);
    }
    assert.match(result.problems[2].errors.join(' '), /ui\.accent/);
});

test('stored themes: anything that is not a list is one problem, and nothing throws', () => {
    assert.deepEqual(readStoredThemes(undefined), { themes: [], problems: [] });
    assert.deepEqual(readStoredThemes([]), { themes: [], problems: [] });
    // eslint-disable-next-line no-null/no-null
    for (const value of [null, 'text', 42, true, {}, { 0: { name: 'A', base: 'dark' }, length: 1 }]) {
        const result = readStoredThemes(value);
        assert.deepEqual(result.themes, []);
        assert.equal(result.problems.length, 1);
        assert.equal(result.problems[0].index, -1);
        assert.equal(result.problems[0].label, 'locker.themes.custom');
    }
});

test('fallback theme: dark themes fall back to Midnight Lab, light ones to Paper', () => {
    assert.equal(fallbackThemeId(undefined), 'midnight-lab');
    assert.equal(fallbackThemeId(BUILTIN_THEMES['midnight-lab']), 'midnight-lab');
    assert.equal(fallbackThemeId(BUILTIN_THEMES['pit-lane']), 'midnight-lab');
    assert.equal(fallbackThemeId(BUILTIN_THEMES['pixel-grove']), 'midnight-lab');
    assert.equal(fallbackThemeId(BUILTIN_THEMES.paper), 'paper');
});

test('chrome font size: the interface size, kept inside what fixed-height chrome can show', () => {
    assert.equal(chromeFontSize(13), 13);
    assert.equal(chromeFontSize(11), 11);
    assert.equal(chromeFontSize(16), 16);
    assert.equal(chromeFontSize(14.5), 14.5);
    assert.equal(chromeFontSize(THEME_LIMITS.fontSize.min), CHROME_FONT_SIZE.min);
    assert.equal(chromeFontSize(THEME_LIMITS.fontSize.max), CHROME_FONT_SIZE.max);
    for (const bad of [NaN, Infinity, -Infinity, '13' as unknown as number, undefined as unknown as number]) {
        const size = chromeFontSize(bad);
        assert.ok(size >= CHROME_FONT_SIZE.min && size <= CHROME_FONT_SIZE.max, String(bad));
    }
    assert.ok(CHROME_FONT_SIZE.min >= THEME_LIMITS.fontSize.min && CHROME_FONT_SIZE.max <= THEME_LIMITS.fontSize.max);
});
