// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkContrast } from '../src/common/theme-contrast.js';
import {
    applyPickedColor, CHAT_COLOR_FIELDS, CODE_COLOR_FIELDS, colorPickerValue, createDraft, describeContrastPair, draftFieldText, FieldResult, hasDraftErrors,
    isDraftChanged, isThemeDraftField, numberFieldRange, parseFontField, parseHexField, parseNameField, parseNumberField, sameTheme, setDraftField,
    settleDraftField, stepNumberField, THEME_FIELD_LABELS, ThemeDraft, ThemeDraftField, themeFieldLabel, themeFieldValue, UI_COLOR_FIELDS
} from '../src/common/theme-draft.js';
import { cloneTheme } from '../src/common/theme-io.js';
import { BUILTIN_THEME_IDS, BUILTIN_THEMES } from '../src/common/theme-presets.js';
import { CHAT_COLOR_KEYS, CODE_COLOR_KEYS, LockerTheme, THEME_LIMITS, UI_COLOR_KEYS } from '../src/common/theme-types.js';
import { parseTheme } from '../src/common/theme-validate.js';

const MIDNIGHT = BUILTIN_THEMES['midnight-lab'];

function value<T>(result: FieldResult<T>): T {
    if (!result.ok) {
        assert.fail(result.error);
    }
    return result.value;
}

function error<T>(result: FieldResult<T>): string {
    if (result.ok) {
        assert.fail(`expected a problem, got ${String(result.value)}`);
    }
    assert.ok(result.error.length > 0);
    assert.ok(!result.error.endsWith('.'), result.error);
    return result.error;
}

function edit(draft: ThemeDraft, ...steps: [ThemeDraftField, string | boolean][]): ThemeDraft {
    return steps.reduce((current, [field, input]) => setDraftField(current, field, input), draft);
}

test('hex field: accepts #rgb, #rrggbb and #rrggbbaa and returns the canonical spelling', () => {
    assert.equal(value(parseHexField('#abc')), '#aabbcc');
    assert.equal(value(parseHexField('#ABC')), '#aabbcc');
    assert.equal(value(parseHexField('#7856FF')), '#7856ff');
    assert.equal(value(parseHexField('#7856ff55')), '#7856ff55');
    assert.equal(value(parseHexField('#7856FF80')), '#7856ff80');
    // Fully opaque alpha is the same color as no alpha.
    assert.equal(value(parseHexField('#7856ffff')), '#7856ff');
    assert.equal(value(parseHexField('#00000000')), '#00000000');
});

test('hex field: forgives a missing # and spaces around the value', () => {
    assert.equal(value(parseHexField('7856ff')), '#7856ff');
    assert.equal(value(parseHexField('  #7856ff \n')), '#7856ff');
    assert.equal(value(parseHexField('abc')), '#aabbcc');
    assert.equal(value(parseHexField('7856FF55')), '#7856ff55');
});

test('hex field: refuses everything that is not one of the three hex forms', () => {
    const bad = [
        '', '   ', '#', '#a', '#ab', '#abcd', '#abcde', '#abcdefa', '#abcdefabc', '#ggg', '#12345g', 'red', 'rgb(1,2,3)', 'rgba(0,0,0,.5)', 'hsl(0 0% 0%)',
        'var(--x)', 'transparent', '##abc', '#abc;', '#abc}body{color:red', 'url(x)', '#abc #def', '0x7856ff', '#7856ff/**/', '#７８５６ｆｆ'
    ];
    for (const text of bad) {
        error(parseHexField(text));
    }
    assert.match(error(parseHexField('')), /Enter a color/);
    assert.match(error(parseHexField('blue')), /#rgb, #rrggbb or #rrggbbaa/);
});

test('hex field: whatever it accepts is accepted by the engine unchanged', () => {
    for (const text of ['#abc', 'ABC', '#7856FF', '#7856ff55', '7856ffff']) {
        const color = value(parseHexField(text));
        const parsed = parseTheme({ name: 'T', base: 'dark', ui: { accent: color } });
        assert.ok(parsed.ok);
        assert.equal(parsed.ok && parsed.theme.ui.accent, color);
    }
});

test('color picker: shows the opaque part and keeps the see-through part when a color is picked', () => {
    assert.equal(colorPickerValue('#7856ff55'), '#7856ff');
    assert.equal(colorPickerValue('#ABC'), '#aabbcc');
    assert.equal(colorPickerValue('#7856ff'), '#7856ff');
    assert.equal(colorPickerValue('nonsense'), '#000000');

    assert.equal(applyPickedColor('#7856ff55', '#00ff00'), '#00ff0055');
    assert.equal(applyPickedColor('#7856ff', '#00FF00'), '#00ff00');
    assert.equal(applyPickedColor('#abc', '#112233'), '#112233');
    // An opaque alpha is not carried along as a pointless "ff".
    assert.equal(applyPickedColor('#7856ffff', '#00ff00'), '#00ff00');
    // The picker never produces alpha; if something else does, it is dropped rather than doubled.
    assert.equal(applyPickedColor('#7856ff55', '#00ff0080'), '#00ff0055');
    // A value that is not a color leaves things as they were.
    assert.equal(applyPickedColor('#7856ff55', 'red'), '#7856ff55');
    assert.equal(applyPickedColor('nonsense', '#00ff00'), '#00ff00');
});

test('number field: plain numbers inside the range only', () => {
    const size = THEME_LIMITS.fontSize;
    assert.equal(value(parseNumberField('13', size)), 13);
    assert.equal(value(parseNumberField(' 13.5 ', size)), 13.5);
    assert.equal(value(parseNumberField('8', size)), 8);
    assert.equal(value(parseNumberField('32', size)), 32);
    assert.equal(value(parseNumberField('+14', size)), 14);
    assert.equal(value(parseNumberField('1.', THEME_LIMITS.lineHeight)), 1);
    assert.equal(value(parseNumberField('.5', { min: 0, max: 1 })), 0.5);
    assert.equal(value(parseNumberField('0', THEME_LIMITS.radius)), 0);
    // A comma is the decimal sign on many keyboards.
    assert.equal(value(parseNumberField('13,5', size)), 13.5);
    assert.equal(value(parseNumberField('1,', THEME_LIMITS.lineHeight)), 1);
    assert.equal(value(parseNumberField(',5', { min: 0, max: 1 })), 0.5);

    for (const text of ['', ' ', 'abc', '13px', '1e1', '0x10', 'NaN', 'Infinity', '-Infinity', '1 2', '--1', '1.2.3', '1,2,3', '1.2,3', '1,000.5', '.', ',', '+', '-']) {
        assert.match(error(parseNumberField(text, size)), /Enter a number from 8 to 32/, text);
    }
    for (const text of ['7.99', '32.01', '0', '-13', '1000']) {
        assert.match(error(parseNumberField(text, size)), /Must be from 8 to 32/, text);
    }
});

test('number field: the arrow keys step without leaving the range or collecting rounding noise', () => {
    const size = THEME_LIMITS.fontSize;
    const lineHeight = THEME_LIMITS.lineHeight;
    assert.equal(stepNumberField(13, 1, 1, size), 14);
    assert.equal(stepNumberField(13, 1, -1, size), 12);
    assert.equal(stepNumberField(1.5, 0.05, 1, lineHeight), 1.55);
    assert.equal(stepNumberField(1.5, 0.05, -1, lineHeight), 1.45);
    assert.equal(stepNumberField(1.1, 0.05, 1, lineHeight), 1.15);

    // A value between two steps moves to the next whole step in the direction asked for.
    assert.equal(stepNumberField(13.4, 1, 1, size), 14);
    assert.equal(stepNumberField(13.4, 1, -1, size), 12);
    assert.equal(stepNumberField(13.5, 1, -1, size), 13);

    // The ends of the range hold.
    assert.equal(stepNumberField(size.max, 1, 1, size), size.max);
    assert.equal(stepNumberField(size.min, 1, -1, size), size.min);
    assert.equal(stepNumberField(lineHeight.max, 0.05, 1, lineHeight), lineHeight.max);
    assert.equal(stepNumberField(lineHeight.min, 0.05, -1, lineHeight), lineHeight.min);

    // Walking the whole line height range up in steps lands on every step exactly, and each is a value the field accepts.
    let current: number = lineHeight.min;
    for (let index = 0; index < 100 && current < lineHeight.max; index++) {
        const next = stepNumberField(current, 0.05, 1, lineHeight);
        assert.ok(next > current, `${current} -> ${next}`);
        assert.ok(String(next).length <= 4, String(next));
        assert.equal(value(parseNumberField(String(next), lineHeight)), next);
        current = next;
    }
    assert.equal(current, lineHeight.max);

    // Nothing sensible to do: the value stays.
    assert.equal(stepNumberField(13, 0, 1, size), 13);
    assert.equal(stepNumberField(13, -1, 1, size), 13);
    assert.ok(Number.isNaN(stepNumberField(NaN, 1, 1, size)));
});

test('number field: each field uses the limits of the engine', () => {
    assert.deepEqual(numberFieldRange('ui.radius'), THEME_LIMITS.radius);
    assert.deepEqual(numberFieldRange('fonts.uiSize'), THEME_LIMITS.fontSize);
    assert.deepEqual(numberFieldRange('fonts.codeSize'), THEME_LIMITS.fontSize);
    assert.deepEqual(numberFieldRange('fonts.lineHeight'), THEME_LIMITS.lineHeight);
});

test('font field: plain font names only, trimmed', () => {
    assert.equal(value(parseFontField('Inter')), 'Inter');
    assert.equal(value(parseFontField('  JetBrains Mono  ')), 'JetBrains Mono');
    assert.equal(value(parseFontField('Fira_Code-Retina')), 'Fira_Code-Retina');
    assert.equal(value(parseFontField('system-ui')), 'system-ui');
    assert.equal(value(parseFontField('a'.repeat(THEME_LIMITS.fontNameMaxLength))), 'a'.repeat(THEME_LIMITS.fontNameMaxLength));

    assert.match(error(parseFontField('')), /Enter the name of a font/);
    assert.match(error(parseFontField('   ')), /Enter the name of a font/);
    const bad = [
        'Inter, serif', '"Inter"', "'Inter'", 'Inter;', 'Inter}', 'a{b', 'url(x)', 'Inter\\', 'Inter/Bold', 'x:y', 'Inter!important', '-Inter', '_Inter',
        ' ; color: red', 'Noto Sans 日本語', 'a'.repeat(THEME_LIMITS.fontNameMaxLength + 1), 'In\nter', '</style>'
    ];
    for (const text of bad) {
        assert.match(error(parseFontField(text)), /Use only letters, numbers, spaces/, text);
    }
});

test('name field: one line, 1 to 64 characters once trimmed', () => {
    assert.equal(value(parseNameField('My theme')), 'My theme');
    assert.equal(value(parseNameField('   My theme  ')), 'My theme');
    assert.equal(value(parseNameField('Été à 東京 "quoted" </script>')), 'Été à 東京 "quoted" </script>');
    assert.equal(value(parseNameField('x'.repeat(THEME_LIMITS.nameMaxLength))), 'x'.repeat(THEME_LIMITS.nameMaxLength));
    // Spaces around the name do not count towards the limit.
    assert.equal(value(parseNameField(' ' + 'x'.repeat(THEME_LIMITS.nameMaxLength) + ' ')), 'x'.repeat(THEME_LIMITS.nameMaxLength));

    assert.match(error(parseNameField('')), /Give the theme a name/);
    assert.match(error(parseNameField('  \u00a0 ')), /Give the theme a name/);
    assert.match(error(parseNameField('x'.repeat(THEME_LIMITS.nameMaxLength + 1))), /64 characters or fewer \(this one has 65\)/);
    for (const text of ['a\nb', 'a\tb', 'a\u0000b', 'a\u007fb', 'a\u0085b', 'a\u2028b', 'a\u2029b', '\r']) {
        assert.match(error(parseNameField(text)), /line breaks or control characters/, JSON.stringify(text));
    }
});

test('name field: agrees with the engine about what is a valid name', () => {
    const names = ['My theme', '  padded  ', '', '   ', 'x'.repeat(64), 'x'.repeat(65), 'a\nb', 'a\u2028b', 'a\u009fb', 'a\u00a0b', '🎨', 'Ünïcödé'];
    for (const name of names) {
        const mine = parseNameField(name);
        const engine = parseTheme({ name, base: 'dark' });
        assert.equal(mine.ok, engine.ok, JSON.stringify(name));
        if (mine.ok && engine.ok) {
            assert.equal(mine.value, engine.theme.name);
        }
    }
});

test('labels: every editable field has one, and nothing else does', () => {
    const fields: string[] = [
        'name', 'base',
        ...UI_COLOR_KEYS.map(key => `ui.${key}`), 'ui.radius', 'ui.density',
        ...CHAT_COLOR_KEYS.map(key => `chat.${key}`),
        ...CODE_COLOR_KEYS.map(key => `code.${key}`),
        'fonts.ui', 'fonts.code', 'fonts.uiSize', 'fonts.codeSize', 'fonts.lineHeight', 'fonts.ligatures'
    ];
    assert.deepEqual(Object.keys(THEME_FIELD_LABELS).sort(), [...fields].sort());
    for (const field of fields) {
        assert.equal(isThemeDraftField(field), true, field);
        assert.ok(themeFieldLabel(field).length > 0);
        assert.notEqual(themeFieldLabel(field), field);
    }
    const labels = Object.values(THEME_FIELD_LABELS);
    assert.equal(new Set(labels).size, labels.length, 'two fields share a label');
    assert.deepEqual(UI_COLOR_FIELDS, UI_COLOR_KEYS.map(key => `ui.${key}`));
    assert.deepEqual(CHAT_COLOR_FIELDS, CHAT_COLOR_KEYS.map(key => `chat.${key}`));
    assert.deepEqual(CODE_COLOR_FIELDS, CODE_COLOR_KEYS.map(key => `code.${key}`));
    for (const notAField of ['', 'ui', 'ui.', 'version', 'toString', 'constructor', '__proto__', 'ui.nope', 'hasOwnProperty']) {
        assert.equal(isThemeDraftField(notAField), false, notAField);
        assert.equal(themeFieldLabel(notAField), notAField);
    }
});

test('labels: every contrast pair the engine reports can be described in words', () => {
    for (const id of BUILTIN_THEME_IDS) {
        for (const check of checkContrast(BUILTIN_THEMES[id])) {
            const words = describeContrastPair(check);
            assert.ok(!words.includes('.'), `${check.pair} has no label: ${words}`);
            assert.match(words, /^.+ on .+$/);
        }
    }
    assert.equal(describeContrastPair({ foreground: 'ui.muted', background: 'ui.surface' }), 'Muted text on Panels');
    assert.equal(describeContrastPair({ foreground: 'code.keyword', background: 'ui.background' }), 'Keywords on Background');
    assert.equal(describeContrastPair({ foreground: 'ui.text', background: 'chat.userBubble' }), 'Text on Your messages');
});

test('draft: starts as an exact, separate copy of the theme', () => {
    for (const id of BUILTIN_THEME_IDS) {
        const theme = BUILTIN_THEMES[id];
        const draft = createDraft(theme);
        assert.deepEqual(draft.theme, theme);
        assert.notEqual(draft.theme, theme);
        assert.notEqual(draft.theme.ui, theme.ui);
        assert.equal(Object.isFrozen(draft.theme), false);
        assert.deepEqual(draft.text, {});
        assert.deepEqual(draft.errors, {});
        assert.equal(hasDraftErrors(draft), false);
        assert.equal(isDraftChanged(draft, theme), false);
        assert.equal(sameTheme(draft.theme, theme), true);
    }
});

test('draft: a valid edit changes exactly that field and nothing else', () => {
    const edits: [ThemeDraftField, string | boolean, unknown][] = [
        ['name', 'Sunset', 'Sunset'],
        ['base', 'light', 'light'],
        ['ui.accent', '#FF8800', '#ff8800'],
        ['ui.selection', '#ff880040', '#ff880040'],
        ['ui.radius', '4', 4],
        ['ui.radius', '0', 0],
        ['ui.density', 'roomy', 'roomy'],
        ['chat.userBubble', '#123', '#112233'],
        ['code.keyword', 'ff00aa', '#ff00aa'],
        ['fonts.ui', 'Atkinson Hyperlegible', 'Atkinson Hyperlegible'],
        ['fonts.code', 'Fira Code', 'Fira Code'],
        ['fonts.uiSize', '15', 15],
        ['fonts.codeSize', '12.5', 12.5],
        ['fonts.lineHeight', '1.65', 1.65],
        ['fonts.ligatures', false, false]
    ];
    for (const id of BUILTIN_THEME_IDS) {
        const theme = BUILTIN_THEMES[id];
        for (const [field, input, expected] of edits) {
            const draft = setDraftField(createDraft(theme), field, input);
            assert.deepEqual(draft.errors, {}, `${id} ${field}`);
            assert.equal(themeFieldValue(draft.theme, field), expected, `${id} ${field}`);
            // Put the old value back by hand: the rest must be untouched.
            const restored = cloneTheme(draft.theme);
            const [section, key] = field.includes('.') ? field.split('.') : [undefined, field];
            const target = (section ? restored[section as 'ui'] : restored) as unknown as Record<string, unknown>;
            const source = (section ? theme[section as 'ui'] : theme) as unknown as Record<string, unknown>;
            target[key] = source[key];
            assert.deepEqual(restored, theme, `${id} ${field} changed something else`);
            assert.ok(parseTheme(draft.theme).ok);
        }
    }
});

test('draft: every color field of every section can be edited', () => {
    let draft = createDraft(MIDNIGHT);
    for (const field of [...UI_COLOR_FIELDS, ...CHAT_COLOR_FIELDS, ...CODE_COLOR_FIELDS]) {
        draft = setDraftField(draft, field, '#0a0b0c');
        assert.equal(themeFieldValue(draft.theme, field), '#0a0b0c', field);
    }
    assert.deepEqual(draft.errors, {});
    assert.deepEqual(draft.text, {});
    assert.equal(isDraftChanged(draft, MIDNIGHT), true);
});

test('draft: a wrong value keeps the last valid one, the typed text and a message', () => {
    const start = createDraft(MIDNIGHT);
    const draft = edit(start, ['ui.accent', '#12'], ['fonts.uiSize', '99'], ['fonts.ui', 'Inter; color: red'], ['name', '   '], ['ui.radius', 'big']);
    assert.deepEqual(draft.theme, MIDNIGHT);
    assert.equal(draftFieldText(draft, 'ui.accent'), '#12');
    assert.equal(draftFieldText(draft, 'fonts.uiSize'), '99');
    assert.equal(draftFieldText(draft, 'fonts.ui'), 'Inter; color: red');
    assert.equal(draftFieldText(draft, 'name'), '   ');
    assert.equal(draftFieldText(draft, 'ui.radius'), 'big');
    assert.deepEqual(Object.keys(draft.errors).sort(), ['fonts.ui', 'fonts.uiSize', 'name', 'ui.accent', 'ui.radius']);
    assert.match(draft.errors['fonts.uiSize'] ?? '', /Must be from 8 to 32/);
    assert.equal(hasDraftErrors(draft), true);
    // Unsaved typing counts as a change even though the theme is the same.
    assert.equal(isDraftChanged(draft, MIDNIGHT), true);
    // The original draft object was not modified.
    assert.deepEqual(start.errors, {});
    assert.deepEqual(start.text, {});

    // Fixing a field clears its message and leaves the others.
    const fixed = setDraftField(draft, 'ui.accent', '#123456');
    assert.equal(fixed.errors['ui.accent'], undefined);
    assert.equal(fixed.theme.ui.accent, '#123456');
    assert.equal(Object.keys(fixed.errors).length, 4);
    // Losing focus does not hide a problem.
    assert.equal(settleDraftField(fixed, 'name'), fixed);
    assert.equal(draftFieldText(settleDraftField(fixed, 'name'), 'name'), '   ');
});

test('draft: wrong kinds of input are refused, never stored', () => {
    const start = createDraft(MIDNIGHT);
    const wrong: [ThemeDraftField, string | boolean][] = [
        ['base', 'sepia'], ['base', ''], ['base', true], ['ui.density', 'huge'], ['ui.density', false], ['fonts.ligatures', 'true'], ['fonts.ligatures', ''],
        ['ui.accent', true], ['fonts.uiSize', false], ['name', true], ['fonts.code', false]
    ];
    for (const [field, input] of wrong) {
        const draft = setDraftField(start, field, input);
        assert.deepEqual(draft.theme, MIDNIGHT, field);
        assert.ok((draft.errors[field] ?? '').length > 0, field);
    }
});

test('draft: the text field shows what was typed until it loses focus', () => {
    let draft = setDraftField(createDraft(MIDNIGHT), 'ui.accent', '#ABC');
    assert.equal(draft.theme.ui.accent, '#aabbcc');
    assert.equal(draftFieldText(draft, 'ui.accent'), '#ABC');
    draft = settleDraftField(draft, 'ui.accent');
    assert.equal(draftFieldText(draft, 'ui.accent'), '#aabbcc');
    assert.deepEqual(draft.text, {});

    draft = setDraftField(draft, 'name', 'My theme ');
    assert.equal(draft.theme.name, 'My theme');
    assert.equal(draftFieldText(draft, 'name'), 'My theme ');
    draft = setDraftField(draft, 'name', 'My theme x');
    assert.equal(draftFieldText(draft, 'name'), 'My theme x');
    assert.deepEqual(draft.text, {});

    draft = setDraftField(draft, 'fonts.codeSize', '14.0');
    assert.equal(draft.theme.fonts.codeSize, 14);
    assert.equal(draftFieldText(draft, 'fonts.codeSize'), '14.0');
    assert.equal(draftFieldText(settleDraftField(draft, 'fonts.codeSize'), 'fonts.codeSize'), '14');

    // Values that arrive already canonical (a color picker, a slider) leave no typed text behind.
    draft = setDraftField(setDraftField(draft, 'ui.accent', '#abc'), 'ui.accent', applyPickedColor('#aabbcc', '#010203'));
    assert.equal(draft.text['ui.accent'], undefined);
    assert.equal(draftFieldText(draft, 'ui.accent'), '#010203');
    // Settling a field nobody typed in is a no-op.
    assert.equal(settleDraftField(draft, 'ui.border'), draft);
    // Selects and checkboxes never keep text.
    assert.equal(setDraftField(draft, 'base', 'light').text.base, undefined);
    assert.equal(draftFieldText(setDraftField(draft, 'fonts.ligatures', false), 'fonts.ligatures'), 'false');
});

test('draft: changed means different from the baseline, and editing back is not a change', () => {
    const baseline: LockerTheme = cloneTheme(BUILTIN_THEMES.paper);
    let draft = createDraft(baseline);
    assert.equal(isDraftChanged(draft, baseline), false);
    draft = setDraftField(draft, 'ui.radius', '12');
    assert.equal(isDraftChanged(draft, baseline), true);
    draft = setDraftField(draft, 'ui.radius', String(baseline.ui.radius));
    assert.equal(isDraftChanged(draft, baseline), false);
    // Typing the same color in another spelling is not a change either.
    draft = setDraftField(draft, 'ui.accent', baseline.ui.accent.toUpperCase());
    assert.equal(isDraftChanged(draft, baseline), false);
    assert.equal(sameTheme(draft.theme, BUILTIN_THEMES['pit-lane']), false);
});

test('draft: the selection keeps its see-through part through a color picker edit', () => {
    const draft = createDraft(MIDNIGHT);
    const current = draft.theme.ui.selection;
    assert.equal(current.length, 9, 'the default selection is expected to be see-through');
    const next = setDraftField(draft, 'ui.selection', applyPickedColor(current, '#ff0000'));
    assert.equal(next.theme.ui.selection, '#ff0000' + current.slice(7));
    assert.deepEqual(next.errors, {});
});

test('draft: nothing a field accepts can smuggle CSS into the theme', () => {
    const hostile = ['red;background:url(x)', '#fff;}', 'expression(alert(1))', '</style><script>', '#fff/*', 'var(--theia-foreground)', 'calc(1px)', '\\66 66'];
    let draft = createDraft(MIDNIGHT);
    for (const text of hostile) {
        for (const field of ['ui.accent', 'fonts.ui', 'fonts.code', 'fonts.uiSize', 'ui.radius', 'ui.density', 'base'] as const) {
            draft = setDraftField(draft, field, text);
            assert.ok(draft.errors[field], `${field} accepted ${text}`);
        }
    }
    assert.deepEqual(draft.theme, MIDNIGHT);
});
