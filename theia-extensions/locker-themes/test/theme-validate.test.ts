// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkContrast } from '../src/common/theme-contrast.js';
import { LockerTheme, THEME_LIMITS } from '../src/common/theme-types.js';
import { parseTheme, parseThemeJson, ParseThemeResult } from '../src/common/theme-validate.js';

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;

function expectTheme(result: ParseThemeResult): { theme: LockerTheme, warnings: string[] } {
    if (!result.ok) {
        assert.fail(`expected a valid theme, got errors: ${result.errors.join(' | ')}`);
    }
    return result;
}

function expectErrors(result: ParseThemeResult): string[] {
    if (result.ok) {
        assert.fail(`expected errors, got a theme with warnings: ${result.warnings.join(' | ')}`);
    }
    assert.ok(result.errors.length > 0);
    return result.errors;
}

/** A valid theme with one field replaced, e.g. `withField('ui', 'accent', 'red')`. */
function withField(section: string, key: string, value: unknown): Record<string, unknown> {
    return { name: 'Test', base: 'dark', [section]: { [key]: value } };
}

function assertComplete(theme: LockerTheme): void {
    for (const section of [theme.ui, theme.chat, theme.code] as object[]) {
        for (const [key, value] of Object.entries(section)) {
            if (key !== 'radius' && key !== 'density') {
                assert.match(value, HEX, key);
            }
        }
    }
    assert.equal(Object.keys(theme.ui).length, 12);
    assert.equal(Object.keys(theme.chat).length, 3);
    assert.equal(Object.keys(theme.code).length, 7);
    assert.equal(Object.keys(theme.fonts).length, 6);
    assert.equal(theme.version, 1);
}

test('accepts a minimal theme and fills in the rest', () => {
    const { theme, warnings } = expectTheme(parseTheme({ name: '  Mini  ', base: 'dark', ui: { accent: '#F0A', background: '#101010' } }));
    assert.deepEqual(warnings, []);
    assert.equal(theme.name, 'Mini');
    assert.equal(theme.base, 'dark');
    assert.equal(theme.ui.accent, '#ff00aa');
    assert.equal(theme.ui.background, '#101010');
    assert.equal(theme.ui.selection, '#ff00aa55');
    assert.equal(theme.ui.radius, 10);
    assert.equal(theme.ui.density, 'cozy');
    assert.equal(theme.chat.aiBubble, theme.ui.surface);
    assert.equal(theme.code.variable, theme.ui.text);
    assert.deepEqual(theme.fonts, { ui: 'Inter', code: 'JetBrains Mono', uiSize: 13, codeSize: 14, lineHeight: 1.5, ligatures: true });
    assertComplete(theme);
});

test('a theme with only a name and a base is complete and readable', () => {
    for (const base of ['dark', 'light']) {
        const { theme, warnings } = expectTheme(parseTheme({ name: 'Bare', base }));
        assert.deepEqual(warnings, []);
        assertComplete(theme);
        assert.deepEqual(checkContrast(theme).filter(check => !check.ok), [], base);
    }
});

test('defaults stay readable on unusual backgrounds', () => {
    const backgrounds = ['#000000', '#1b2b1b', '#2a1030', '#3a3a3a', '#808080', '#c0c0c0', '#fdf6e3', '#ffffff'];
    for (const base of ['dark', 'light']) {
        for (const background of backgrounds) {
            const { theme } = expectTheme(parseTheme({ name: 'Odd', base, ui: { background } }));
            assertComplete(theme);
            assert.deepEqual(checkContrast(theme).filter(check => !check.ok), [], `${base} on ${background}`);
        }
    }
});

test('keeps every value of a complete theme', () => {
    const input = {
        name: 'Full', base: 'light', version: 1,
        ui: {
            accent: '#123456', background: '#FFFFFF', surface: '#eee', text: '#111111', muted: '#555555', border: '#cccccc',
            success: '#006600', warning: '#885500', error: '#aa0000', selection: '#12345633', radius: 0, density: 'roomy'
        },
        chat: { userBubble: '#ddeeff', aiBubble: '#eeeeee', thinking: '#f4f4f4' },
        code: { keyword: '#770088', string: '#116611', comment: '#666666', function: '#0044aa', type: '#775500', number: '#aa3300', variable: '#111111' },
        fonts: { ui: 'Atkinson Hyperlegible', code: 'Fira_Code-Retina', uiSize: 8, codeSize: 32, lineHeight: 2.5, ligatures: false }
    };
    const { theme, warnings } = expectTheme(parseTheme(input));
    assert.deepEqual(warnings, []);
    assert.deepEqual(theme, { ...input, ui: { ...input.ui, background: '#ffffff', surface: '#eeeeee' } });
});

test('rejects anything but hex in color fields, naming the field', () => {
    assert.deepEqual(expectErrors(parseTheme(withField('ui', 'accent', 'red'))), ['ui.accent: "red" is not a hex color like #7c5cff']);
    const bad = [
        'rgb(1, 2, 3)', 'hsl(0 0% 0%)', '#12', '#1234', '#12345', '#1234567', '#123456789', '#gggggg', '7c5cff', '', ' #fff', '#fff ',
        'transparent', 'currentColor', 'var(--theia-foreground)', 'url(javascript:alert(1))', '#fff; background: url(https://example.com/x.png)',
        '#fff}body{display:none}', 'expression(alert(1))', '#fff\n', 16777215, true, ['#fff'], { hex: '#fff' }
    ];
    // eslint-disable-next-line no-null/no-null
    for (const value of [...bad, null]) {
        for (const [section, key] of [['ui', 'background'], ['ui', 'selection'], ['chat', 'userBubble'], ['code', 'keyword']]) {
            const errors = expectErrors(parseTheme(withField(section, key, value)));
            assert.equal(errors.length, 1);
            assert.ok(errors[0].startsWith(`${section}.${key}: `), errors[0]);
            assert.ok(errors[0].endsWith('is not a hex color like #7c5cff'), errors[0]);
        }
    }
});

test('rejects font names that are not plain words, naming the field', () => {
    const bad = [
        'Inter; } body { display:none', 'url(javascript:alert(1))', '"Inter"', "Inter', serif", 'Inter, serif', 'Inter\\', 'Inter\nMono', 'Inter/*',
        '</style><script>alert(1)</script>', 'expression(alert(1))', '@import url(x)', 'Ünïcode', '', '   ', '-Inter', 'a'.repeat(65), 42, true, ['Inter'], {}
    ];
    for (const value of bad) {
        for (const key of ['ui', 'code']) {
            const errors = expectErrors(parseTheme(withField('fonts', key, value)));
            assert.equal(errors.length, 1);
            assert.ok(errors[0].startsWith(`fonts.${key}: `), errors[0]);
            assert.ok(errors[0].includes('is not a font name'), errors[0]);
        }
    }
    const { theme } = expectTheme(parseTheme(withField('fonts', 'ui', '  IBM Plex Sans  ')));
    assert.equal(theme.fonts.ui, 'IBM Plex Sans');
    assert.equal(expectTheme(parseTheme(withField('fonts', 'code', 'a'.repeat(64)))).theme.fonts.code.length, 64);
});

test('clamps numbers that are out of range and says so', () => {
    const cases: [string, string, number, number][] = [
        ['ui', 'radius', -1, 0], ['ui', 'radius', 30, 24], ['fonts', 'uiSize', 4, 8], ['fonts', 'uiSize', 100, 32],
        ['fonts', 'codeSize', 0, 8], ['fonts', 'codeSize', 33, 32], ['fonts', 'lineHeight', 0.5, 1], ['fonts', 'lineHeight', 3, 2.5]
    ];
    for (const [section, key, value, expected] of cases) {
        const { theme, warnings } = expectTheme(parseTheme(withField(section, key, value)));
        assert.equal((theme as unknown as Record<string, Record<string, unknown>>)[section][key], expected);
        assert.equal(warnings.length, 1);
        assert.ok(warnings[0].startsWith(`${section}.${key}: ${value} is outside `), warnings[0]);
        assert.ok(warnings[0].endsWith(`using ${expected}`), warnings[0]);
    }
    const edges = expectTheme(parseTheme({ name: 'Edges', base: 'dark', ui: { radius: 24 }, fonts: { uiSize: 8, codeSize: 32, lineHeight: 1 } }));
    assert.deepEqual(edges.warnings, []);
    assert.deepEqual([edges.theme.ui.radius, edges.theme.fonts.uiSize, edges.theme.fonts.codeSize, edges.theme.fonts.lineHeight], [24, 8, 32, 1]);
});

test('rejects numbers that are not numbers, naming the field', () => {
    // eslint-disable-next-line no-null/no-null
    for (const value of ['10', '10px', NaN, Infinity, -Infinity, true, null, [10], { px: 10 }, '10px; } body { display: none']) {
        for (const [section, key] of [['ui', 'radius'], ['fonts', 'uiSize'], ['fonts', 'codeSize'], ['fonts', 'lineHeight']]) {
            const errors = expectErrors(parseTheme(withField(section, key, value)));
            assert.equal(errors.length, 1);
            assert.ok(errors[0].startsWith(`${section}.${key}: `), errors[0]);
            assert.ok(errors[0].includes('is not a number'), errors[0]);
        }
    }
});

test('rejects a bad name, base, version, density or ligatures value', () => {
    assert.ok(expectErrors(parseTheme({ base: 'dark' }))[0].startsWith('name: missing'));
    for (const name of ['', '   ', 'x'.repeat(THEME_LIMITS.nameMaxLength + 1), 42, ['a'], 'two\nlines', 'tab\there', 'bell\u0007']) {
        const errors = expectErrors(parseTheme({ name, base: 'dark' }));
        assert.equal(errors.length, 1);
        assert.ok(errors[0].startsWith('name: '), errors[0]);
    }
    assert.equal(expectTheme(parseTheme({ name: 'x'.repeat(THEME_LIMITS.nameMaxLength), base: 'dark' })).theme.name.length, 64);
    assert.equal(expectTheme(parseTheme({ name: 'Été à 東京 <b>&"', base: 'dark' })).theme.name, 'Été à 東京 <b>&"');

    assert.ok(expectErrors(parseTheme({ name: 'x' }))[0].startsWith('base: missing'));
    for (const base of ['blue', 'Dark', 'hc', 1, true]) {
        assert.deepEqual(expectErrors(parseTheme({ name: 'x', base })), [`base: ${JSON.stringify(base)} must be "dark" or "light"`]);
    }

    for (const version of [0, 2, '1', 1.5]) {
        const errors = expectErrors(parseTheme({ name: 'x', base: 'dark', version }));
        assert.ok(errors[0].startsWith(`version: ${JSON.stringify(version)} is not supported`), errors[0]);
    }

    assert.deepEqual(expectErrors(parseTheme(withField('ui', 'density', 'huge'))), ['ui.density: "huge" must be one of compact, cozy, roomy']);
    assert.deepEqual(expectErrors(parseTheme(withField('fonts', 'ligatures', 'yes'))), ['fonts.ligatures: "yes" must be true or false']);
    for (const density of ['compact', 'cozy', 'roomy']) {
        assert.equal(expectTheme(parseTheme(withField('ui', 'density', density))).theme.ui.density, density);
    }
});

test('rejects input that is not an object, and sections that are not objects', () => {
    // eslint-disable-next-line no-null/no-null
    for (const input of [null, undefined, 42, 'theme', true, [], [{ name: 'x', base: 'dark' }]]) {
        const errors = expectErrors(parseTheme(input));
        assert.equal(errors.length, 1);
        assert.ok(errors[0].startsWith('Theme must be a JSON object'), errors[0]);
    }
    for (const section of ['ui', 'chat', 'code', 'fonts']) {
        // eslint-disable-next-line no-null/no-null
        for (const value of ['dark', 7, [], null]) {
            const errors = expectErrors(parseTheme({ name: 'x', base: 'dark', [section]: value }));
            assert.equal(errors.length, 1);
            assert.ok(errors[0].startsWith(`${section}: `), errors[0]);
        }
    }
});

test('reports every problem at once', () => {
    const errors = expectErrors(parseTheme({
        name: '', base: 'sepia', version: 9,
        ui: { accent: 'red', radius: 'big' }, chat: { thinking: 'blue' }, code: { string: 0 }, fonts: { ui: 'a;b', ligatures: 1 }
    }));
    assert.deepEqual(errors.map(error => error.slice(0, error.indexOf(':'))), [
        'name', 'base', 'version', 'ui.accent', 'ui.radius', 'chat.thinking', 'code.string', 'fonts.ui', 'fonts.ligatures'
    ]);
});

test('strips unknown keys and mentions them', () => {
    const { theme, warnings } = expectTheme(parseTheme({
        name: 'Extra', base: 'dark', author: 'someone', background: { type: 'image', src: 'https://example.com/x.png' },
        ui: { accent: '#ff00aa', glow: true, css: 'body { display: none }' }, fonts: { ui: 'Inter', weight: 700 }
    }));
    assert.deepEqual(warnings, [
        'author: unknown setting, ignored', 'background: unknown setting, ignored',
        'ui.glow: unknown setting, ignored', 'ui.css: unknown setting, ignored', 'fonts.weight: unknown setting, ignored'
    ]);
    assert.deepEqual(Object.keys(theme).sort(), ['base', 'chat', 'code', 'fonts', 'name', 'ui', 'version']);
    assert.equal('glow' in theme.ui, false);
    assert.equal('css' in theme.ui, false);
    assert.equal('weight' in theme.fonts, false);
    assert.equal(JSON.stringify(theme).includes('display'), false);
});

test('does not list an endless number of unknown keys', () => {
    const ui: Record<string, string> = {};
    for (let index = 0; index < 500; index++) {
        ui[`junk${index}`] = 'x';
    }
    const { warnings } = expectTheme(parseTheme({ name: 'Junk', base: 'dark', ui }));
    assert.equal(warnings.length, 6);
    assert.equal(warnings[5], 'ui: 495 more unknown settings ignored');
});

test('is not fooled by __proto__ and other inherited keys', () => {
    const text = '{"name":"Proto","base":"dark","__proto__":{"polluted":true},"ui":{"__proto__":{"accent":"#ff0000"},"constructor":"x"}}';
    const { theme, warnings } = expectTheme(parseThemeJson(text));
    assert.equal(({} as Record<string, unknown>).polluted, undefined);
    assert.equal((theme as unknown as Record<string, unknown>).polluted, undefined);
    assert.notEqual(theme.ui.accent, '#ff0000');
    assert.deepEqual(warnings, ['__proto__: unknown setting, ignored', 'ui.__proto__: unknown setting, ignored', 'ui.constructor: unknown setting, ignored']);

    const inherited = Object.create({ name: 'Inherited', base: 'dark' });
    assert.ok(expectErrors(parseTheme(inherited))[0].startsWith('name: missing'));
});

test('does not change the object it is given', () => {
    const input = { name: ' Keep ', base: 'dark', ui: { accent: '#ABC', radius: 99 }, extra: 1 };
    const before = JSON.stringify(input);
    expectTheme(parseTheme(input));
    assert.equal(JSON.stringify(input), before);
});

test('parseThemeJson reports invalid JSON instead of throwing', () => {
    for (const text of ['', '{', '{ "name": "x", }', 'name: x', '{"name": "x" "base": "dark"}', 'undefined']) {
        const errors = expectErrors(parseThemeJson(text));
        assert.equal(errors.length, 1);
        assert.ok(errors[0].startsWith('Theme file is not valid JSON'), errors[0]);
    }
    assert.ok(expectErrors(parseThemeJson('[]'))[0].startsWith('Theme must be a JSON object'));
    assert.ok(expectErrors(parseThemeJson('"#fff"'))[0].startsWith('Theme must be a JSON object'));
    assert.ok(expectErrors(parseThemeJson(42 as unknown as string))[0].startsWith('Theme file is not text'));
});

test('parseThemeJson refuses oversized files before parsing them', () => {
    const valid = '{"name":"Big","base":"dark"}';
    assert.equal(parseThemeJson(valid + ' '.repeat(THEME_LIMITS.maxFileLength - valid.length)).ok, true);
    assert.deepEqual(expectErrors(parseThemeJson(valid + ' '.repeat(THEME_LIMITS.maxFileLength - valid.length + 1))), ['Theme file is too large (the limit is 64 KB)']);
    assert.deepEqual(expectErrors(parseThemeJson('['.repeat(5000000))), ['Theme file is too large (the limit is 64 KB)']);
});

test('parseThemeJson reads a file that starts with a byte order mark', () => {
    assert.equal(expectTheme(parseThemeJson('\ufeff{"name":"Bom","base":"light"}')).theme.name, 'Bom');
});

test('error messages stay short even for huge values', () => {
    const errors = expectErrors(parseTheme(withField('ui', 'accent', '#'.repeat(50000))));
    assert.ok(errors[0].length < 120, String(errors[0].length));
});
