// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkContrast } from '../src/common/theme-contrast.js';
import { exportTheme, importTheme, slugify } from '../src/common/theme-io.js';
import { BUILTIN_THEME_IDS, BUILTIN_THEMES, DEFAULT_THEME_ID, isBuiltinThemeId } from '../src/common/theme-presets.js';
import { parseTheme } from '../src/common/theme-validate.js';

const FILE_SUFFIX = '.lockertheme.json';

/** The repo's `themes/` folder: `LOCKER_THEMES_DIR`, or the first one found above this file or the working directory. */
function findThemesDir(): string {
    if (process.env.LOCKER_THEMES_DIR) {
        return process.env.LOCKER_THEMES_DIR;
    }
    for (const start of [dirname(fileURLToPath(import.meta.url)), process.cwd()]) {
        for (let dir = start; ; dir = dirname(dir)) {
            if (existsSync(join(dir, 'themes', DEFAULT_THEME_ID + FILE_SUFFIX))) {
                return join(dir, 'themes');
            }
            if (dirname(dir) === dir) {
                break;
            }
        }
    }
    throw new Error('Cannot find the themes/ folder. Run the tests from the repo root or set LOCKER_THEMES_DIR.');
}

test('ids are stable and the default is Graphite', () => {
    assert.deepEqual([...BUILTIN_THEME_IDS], ['graphite', 'midnight-lab', 'paper', 'pit-lane', 'pixel-grove']);
    assert.deepEqual(Object.keys(BUILTIN_THEMES), [...BUILTIN_THEME_IDS]);
    assert.equal(DEFAULT_THEME_ID, 'graphite');
    assert.deepEqual(BUILTIN_THEME_IDS.map(id => BUILTIN_THEMES[id].name), ['Graphite', 'Midnight Lab', 'Paper', 'Pit Lane', 'Pixel Grove']);
    assert.deepEqual(BUILTIN_THEME_IDS.map(id => BUILTIN_THEMES[id].base), ['dark', 'dark', 'light', 'dark', 'dark']);
    for (const id of BUILTIN_THEME_IDS) {
        assert.equal(slugify(BUILTIN_THEMES[id].name), id);
        assert.equal(isBuiltinThemeId(id), true);
    }
    assert.equal(isBuiltinThemeId('my-theme'), false);
});

test('every built-in theme is complete and valid as written', () => {
    for (const id of BUILTIN_THEME_IDS) {
        const result = parseTheme(BUILTIN_THEMES[id]);
        if (!result.ok) {
            assert.fail(`${id}: ${result.errors.join(' | ')}`);
        }
        assert.deepEqual(result.warnings, [], id);
        // Nothing was defaulted, clamped or re-spelled: the preset already is the resolved theme.
        assert.deepEqual(result.theme, BUILTIN_THEMES[id], id);
    }
});

test('every built-in theme passes WCAG AA on every checked pair', () => {
    for (const id of BUILTIN_THEME_IDS) {
        const failing = checkContrast(BUILTIN_THEMES[id]).filter(check => !check.ok);
        assert.deepEqual(failing, [], `${id}: ${failing.map(check => `${check.pair} is ${check.ratio}, needs ${check.required}`).join('; ')}`);
    }
});

test('built-in themes cannot be edited in place', () => {
    const theme = BUILTIN_THEMES[DEFAULT_THEME_ID];
    assert.throws(() => { theme.ui.accent = '#ff0000'; }, TypeError);
    assert.throws(() => { theme.name = 'Changed'; }, TypeError);
    assert.throws(() => { theme.fonts.uiSize = 20; }, TypeError);
});

// Set LOCKER_UPDATE_THEME_FILES=1 to rewrite themes/*.lockertheme.json from the presets in code.
test('themes/*.lockertheme.json are identical to the built-in themes', () => {
    const themesDir = findThemesDir();
    if (process.env.LOCKER_UPDATE_THEME_FILES) {
        for (const id of BUILTIN_THEME_IDS) {
            writeFileSync(join(themesDir, id + FILE_SUFFIX), exportTheme(BUILTIN_THEMES[id]));
        }
    }
    const files = readdirSync(themesDir).filter(file => file.endsWith(FILE_SUFFIX)).sort();
    assert.deepEqual(files, BUILTIN_THEME_IDS.map(id => id + FILE_SUFFIX).sort());
    for (const id of BUILTIN_THEME_IDS) {
        const text = readFileSync(join(themesDir, id + FILE_SUFFIX), 'utf8');
        assert.deepEqual(JSON.parse(text), BUILTIN_THEMES[id], `${id}: the file and the preset in theme-presets.ts differ`);
        const imported = importTheme(text);
        if (!imported.ok) {
            assert.fail(`${id}: ${imported.errors.join(' | ')}`);
        }
        assert.deepEqual(imported.warnings, [], id);
        assert.deepEqual(imported.theme, BUILTIN_THEMES[id], id);
    }
});
