// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cloneTheme, exportTheme, importTheme, slugify } from '../src/common/theme-io.js';
import { BUILTIN_THEME_IDS, BUILTIN_THEMES } from '../src/common/theme-presets.js';
import { LockerTheme } from '../src/common/theme-types.js';
import { parseTheme } from '../src/common/theme-validate.js';

function imported(text: string): LockerTheme {
    const result = importTheme(text);
    if (!result.ok) {
        assert.fail(result.errors.join(' | '));
    }
    assert.deepEqual(result.warnings, []);
    return result.theme;
}

function custom(): LockerTheme {
    const result = parseTheme({
        name: 'Été à 東京 "quoted" \\ </script>', base: 'light',
        ui: { accent: '#C2185B', background: '#FFF', selection: '#c2185b2e', radius: 3.5, density: 'roomy' },
        chat: { userBubble: '#fce4ec' }, code: { keyword: '#6a1b9a' },
        fonts: { ui: 'Atkinson Hyperlegible', code: 'Fira_Code-Retina', uiSize: 15, codeSize: 12.5, lineHeight: 1.65, ligatures: false }
    });
    if (!result.ok) {
        assert.fail(result.errors.join(' | '));
    }
    return result.theme;
}

test('export then import gives back the identical theme', () => {
    const themes = [...BUILTIN_THEME_IDS.map(id => BUILTIN_THEMES[id]), custom()];
    for (const theme of themes) {
        const text = exportTheme(theme);
        const back = imported(text);
        assert.deepEqual(back, theme, theme.name);
        // And again: the second file is byte for byte the first.
        assert.equal(exportTheme(back), text, theme.name);
    }
});

test('export writes indented JSON with a stable key order', () => {
    const theme = BUILTIN_THEMES['midnight-lab'];
    const text = exportTheme(theme);
    assert.ok(text.startsWith('{\n  "name": "Midnight Lab",\n  "base": "dark",\n  "version": 1,\n  "ui": {\n    "accent": "#7856ff",\n'));
    assert.ok(text.endsWith('    "ligatures": true\n  }\n}\n'));
    const data = JSON.parse(text);
    assert.deepEqual(Object.keys(data), ['name', 'base', 'version', 'ui', 'chat', 'code', 'fonts']);
    assert.deepEqual(Object.keys(data.ui), ['accent', 'background', 'surface', 'text', 'muted', 'border', 'success', 'warning', 'error', 'selection', 'radius', 'density']);
    assert.deepEqual(Object.keys(data.chat), ['userBubble', 'aiBubble', 'thinking']);
    assert.deepEqual(Object.keys(data.code), ['keyword', 'string', 'comment', 'function', 'type', 'number', 'variable']);
    assert.deepEqual(Object.keys(data.fonts), ['ui', 'code', 'uiSize', 'codeSize', 'lineHeight', 'ligatures']);

    // The same theme built in another key order, with extra keys, exports to the same text.
    const reversed = (section: object): Record<string, unknown> => {
        const result: Record<string, unknown> = { extra: true };
        for (const [key, value] of Object.entries(section).reverse()) {
            result[key] = value;
        }
        return result;
    };
    const shuffled = {
        extra: true, fonts: reversed(theme.fonts), code: reversed(theme.code), chat: reversed(theme.chat), ui: reversed(theme.ui),
        version: 1, base: 'dark', name: 'Midnight Lab'
    };
    assert.deepEqual(Object.keys(shuffled.ui).slice(0, 3), ['extra', 'density', 'radius']);
    assert.equal(exportTheme(shuffled as unknown as LockerTheme), text);
});

test('import validates like parseTheme', () => {
    const bad = importTheme(exportTheme(BUILTIN_THEMES.paper).replace('"#1f4e9c"', '"blue"'));
    assert.deepEqual(bad, { ok: false, errors: ['ui.accent: "blue" is not a hex color like #7c5cff'] });
    assert.equal(importTheme('not json').ok, false);
    assert.equal(importTheme(' '.repeat(70000)).ok, false);
});

test('cloneTheme makes an independent, editable copy', () => {
    const original = BUILTIN_THEMES['pixel-grove'];
    const copy = cloneTheme(original);
    assert.deepEqual(copy, original);
    assert.notEqual(copy.ui, original.ui);
    copy.ui.accent = '#ff0000';
    copy.fonts.uiSize = 20;
    copy.name = 'Mine';
    assert.equal(original.ui.accent, '#6cc24a');
    assert.equal(original.fonts.uiSize, 13);
    assert.equal(original.name, 'Pixel Grove');
});

test('slugify makes safe ids and file names', () => {
    const cases: [string, string][] = [
        ['Midnight Lab', 'midnight-lab'], ['Pit Lane', 'pit-lane'], ['  My  Théme!! ', 'my-theme'], ['UPPER_case 42', 'upper-case-42'],
        ['a--b__c', 'a-b-c'], ['../../etc/passwd', 'etc-passwd'], ['C:\\Windows\\system32', 'c-windows-system32'], ['.hidden', 'hidden'],
        ['<script>alert(1)</script>', 'script-alert-1-script'], ['', 'theme'], ['   ', 'theme'], ['東京', 'theme'], ['🎨', 'theme'], ['---', 'theme']
    ];
    for (const [name, slug] of cases) {
        assert.equal(slugify(name), slug, JSON.stringify(name));
    }
    const long = slugify('word '.repeat(40));
    assert.ok(long.length <= 48);
    assert.match(long, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    for (const name of ['x'.repeat(200), 'a b'.repeat(30), 'Ünï çødé ñame', 'tab\tnew\nline']) {
        assert.match(slugify(name), /^[a-z0-9]+(-[a-z0-9]+)*$/, name);
    }
});
