// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blend, contrastRatio } from '../src/common/color-utils.js';
import { NON_COLOR_CSS_VARIABLES, toCssVariables, toTokenColors, toVsCodeTheme, toWorkbenchColors } from '../src/common/theme-convert.js';
import { cloneTheme } from '../src/common/theme-io.js';
import { BUILTIN_THEME_IDS, BUILTIN_THEMES } from '../src/common/theme-presets.js';
import { CHAT_COLOR_KEYS, CODE_COLOR_KEYS, LockerTheme, UI_COLOR_KEYS } from '../src/common/theme-types.js';
import { parseTheme } from '../src/common/theme-validate.js';

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/;
const OPAQUE_HEX = /^#[0-9a-f]{6}$/;

function parsed(input: unknown): LockerTheme {
    const result = parseTheme(input);
    if (!result.ok) {
        assert.fail(result.errors.join(' | '));
    }
    return result.theme;
}

/** The presets plus themes that lean on defaults and on see-through colors. */
function sampleThemes(): [string, LockerTheme][] {
    const samples: [string, LockerTheme][] = BUILTIN_THEME_IDS.map((id): [string, LockerTheme] => [id, BUILTIN_THEMES[id]]);
    samples.push(['minimal dark', parsed({ name: 'Minimal', base: 'dark' })]);
    samples.push(['minimal light', parsed({ name: 'Minimal', base: 'light', ui: { accent: '#c2185b' } })]);
    samples.push(['see-through', parsed({
        name: 'Glass', base: 'dark',
        ui: { accent: '#7c5cffcc', background: '#0e0f14f0', surface: '#ffffff10', text: '#ffffffe6', muted: '#ffffff99', border: '#ffffff22', selection: '#ffffff33' },
        chat: { userBubble: '#7c5cff33', aiBubble: '#ffffff0d', thinking: '#00000000' },
        code: { keyword: '#c792eaee', comment: '#ffffff80' }
    })]);
    samples.push(['odd', parsed({ name: 'Odd', base: 'light', ui: { background: '#808080', accent: '#808080', radius: 0, density: 'compact' } })]);
    // Says "light" but is dark, and the other way around.
    samples.push(['mislabeled dark', parsed({ name: 'Mislabeled', base: 'light', ui: { background: '#101014', surface: '#1a1a22', text: '#eeeeee' } })]);
    samples.push(['mislabeled light', parsed({ name: 'Mislabeled', base: 'dark', ui: { background: '#ffffff' } })]);
    return samples;
}

/** What `foreground` looks like on top of `layer`, both taken from a workbench color map. */
function workbenchContrast(colors: Record<string, string>, foreground: string, layer: string): number {
    const base = colors['editor.background'];
    return contrastRatio(colors[foreground], blend(colors[layer], base));
}

test('toCssVariables has every variable the UI relies on', () => {
    const variables = toCssVariables(BUILTIN_THEMES['midnight-lab']);
    const expected = [
        '--locker-accent', '--locker-accent-hover', '--locker-accent-active', '--locker-accent-text', '--locker-accent-soft', '--locker-link',
        '--locker-primary', '--locker-primary-text', '--locker-primary-hover',
        '--locker-bg', '--locker-surface', '--locker-surface-raised', '--locker-text', '--locker-muted', '--locker-border',
        '--locker-hover', '--locker-active', '--locker-success', '--locker-warning', '--locker-error', '--locker-info',
        '--locker-selection', '--locker-shadow', '--locker-chat-user', '--locker-chat-ai', '--locker-chat-thinking',
        '--locker-code-keyword', '--locker-code-string', '--locker-code-comment', '--locker-code-function',
        '--locker-code-type', '--locker-code-number', '--locker-code-variable',
        '--locker-radius', '--locker-radius-small', '--locker-density-scale', '--locker-font-ui', '--locker-font-code',
        '--locker-font-size-ui', '--locker-font-size-code', '--locker-line-height', '--locker-font-ligatures'
    ];
    assert.deepEqual(Object.keys(variables).sort(), [...expected].sort());

    assert.equal(variables['--locker-accent'], '#7856ff');
    assert.equal(variables['--locker-bg'], '#0e0f14');
    assert.equal(variables['--locker-surface'], '#161823');
    assert.equal(variables['--locker-text'], '#e6e6f0');
    assert.equal(variables['--locker-muted'], '#8a8fa3');
    assert.equal(variables['--locker-border'], '#262a3a');
    assert.equal(variables['--locker-success'], '#3fb950');
    assert.equal(variables['--locker-warning'], '#d29922');
    assert.equal(variables['--locker-error'], '#f85149');
    assert.equal(variables['--locker-selection'], '#7856ff55');
    assert.equal(variables['--locker-chat-user'], '#1f2240');
    assert.equal(variables['--locker-chat-ai'], '#161823');
    assert.equal(variables['--locker-chat-thinking'], '#1a1d2e');
    assert.equal(variables['--locker-code-keyword'], '#c792ea');
    assert.equal(variables['--locker-radius'], '10px');
    assert.equal(variables['--locker-radius-small'], '6px');
    assert.equal(variables['--locker-density-scale'], '1');
    assert.equal(variables['--locker-font-ui'], '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    assert.equal(variables['--locker-font-code'], '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", "Courier New", monospace');
    assert.equal(variables['--locker-font-size-ui'], '13px');
    assert.equal(variables['--locker-font-size-code'], '14px');
    assert.equal(variables['--locker-line-height'], '1.5');
    assert.equal(variables['--locker-font-ligatures'], 'normal');
});

test('toCssVariables reflects density, radius, sizes and ligatures', () => {
    const theme = cloneTheme(BUILTIN_THEMES.paper);
    theme.ui.radius = 0;
    theme.ui.density = 'compact';
    theme.fonts = { ui: 'monospace', code: 'Fira Code', uiSize: 15.5, codeSize: 12, lineHeight: 1.75, ligatures: false };
    const variables = toCssVariables(theme);
    assert.equal(variables['--locker-radius'], '0px');
    assert.equal(variables['--locker-radius-small'], '0px');
    assert.equal(variables['--locker-density-scale'], '0.85');
    // A generic family must stay unquoted, or the browser looks for a font literally called "monospace".
    assert.ok(variables['--locker-font-ui'].startsWith('monospace, '));
    assert.ok(variables['--locker-font-code'].startsWith('"Fira Code", '));
    assert.equal(variables['--locker-font-size-ui'], '15.5px');
    assert.equal(variables['--locker-font-size-code'], '12px');
    assert.equal(variables['--locker-line-height'], '1.75');
    assert.equal(variables['--locker-font-ligatures'], 'none');
    theme.ui.density = 'roomy';
    assert.equal(toCssVariables(theme)['--locker-density-scale'], '1.2');
});

test('every color in toCssVariables is a hex color, for every kind of theme', () => {
    for (const [label, theme] of sampleThemes()) {
        const variables = toCssVariables(theme);
        for (const name of NON_COLOR_CSS_VARIABLES) {
            assert.ok(name in variables, name);
        }
        for (const [name, value] of Object.entries(variables)) {
            assert.match(name, /^--locker-[a-z-]+$/);
            if (!NON_COLOR_CSS_VARIABLES.includes(name)) {
                assert.match(value, HEX, `${label}: ${name}`);
            }
        }
        for (const name of ['--locker-bg', '--locker-surface', '--locker-text', '--locker-accent', '--locker-accent-text']) {
            assert.match(variables[name], OPAQUE_HEX, `${label}: ${name}`);
        }
    }
});

test('derived shades are readable', () => {
    for (const [label, theme] of sampleThemes()) {
        const variables = toCssVariables(theme);
        for (const fill of ['--locker-accent', '--locker-accent-hover', '--locker-accent-active']) {
            assert.ok(contrastRatio(variables['--locker-accent-text'], variables[fill]) >= 4.5, `${label}: label on ${fill}`);
        }
        for (const layer of ['--locker-bg', '--locker-surface']) {
            assert.ok(contrastRatio(variables['--locker-link'], variables[layer]) >= 4.5, `${label}: link on ${layer}`);
        }
        assert.ok(contrastRatio(variables['--locker-info'], variables['--locker-bg']) >= 4.5, `${label}: info`);
        assert.notEqual(variables['--locker-accent-hover'], variables['--locker-accent'], label);
    }
});

test('toCssVariables cannot be used to inject CSS, even with a theme that skipped validation', () => {
    const forged = cloneTheme(BUILTIN_THEMES['midnight-lab']) as unknown as Record<string, Record<string, unknown>>;
    forged.fonts.ui = 'Inter; } body { display:none';
    forged.fonts.code = '"; background: url(javascript:alert(1)); "';
    forged.fonts.uiSize = '13px; } body { display: none';
    forged.fonts.codeSize = Infinity;
    forged.fonts.lineHeight = 'expression(alert(1))';
    forged.fonts.ligatures = 'none; color: red';
    forged.ui.radius = '0; } * { display: none';
    forged.ui.density = '__proto__';
    const variables = toCssVariables(forged as unknown as LockerTheme);
    for (const [name, value] of Object.entries(variables)) {
        assert.doesNotMatch(value, /[;{}()\\<>]|url|expression|javascript/i, `${name}: ${value}`);
    }
    assert.equal(variables['--locker-font-ui'], 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif');
    assert.equal(variables['--locker-font-size-ui'], '13px');
    assert.equal(variables['--locker-font-size-code'], '14px');
    assert.equal(variables['--locker-line-height'], '1.5');
    assert.equal(variables['--locker-font-ligatures'], 'normal');
    assert.equal(variables['--locker-radius'], '10px');
    assert.equal(variables['--locker-density-scale'], '1');

});

test('a forged color never reaches the output', () => {
    const sections: Record<string, readonly string[]> = { ui: UI_COLOR_KEYS, chat: CHAT_COLOR_KEYS, code: CODE_COLOR_KEYS };
    for (const color of ['red', 'url(javascript:alert(1))', '#fff; background: url(x)', 'var(--x)', '#fff}body{display:none}', '', 0]) {
        for (const section of Object.keys(sections)) {
            for (const key of sections[section]) {
                const forged = cloneTheme(BUILTIN_THEMES.paper) as unknown as Record<string, Record<string, unknown>>;
                forged[section][key] = color;
                const theme = forged as unknown as LockerTheme;
                // Every color is used by the CSS variables, so that conversion must refuse outright.
                assert.throws(() => toCssVariables(theme), TypeError, `${section}.${key} = ${color}`);
                // The VS Code theme does not use the chat colors. Either it refuses, or nothing forged comes out.
                let colors: string[] = [];
                try {
                    const vscode = toVsCodeTheme(theme);
                    colors = [...Object.values(vscode.colors), ...vscode.tokenColors.map(rule => rule.settings.foreground ?? '#000000')];
                    assert.equal(section, 'chat', `${section}.${key} = ${color} was accepted`);
                } catch (error) {
                    assert.ok(error instanceof TypeError, String(error));
                }
                for (const value of colors) {
                    assert.match(value, HEX);
                }
            }
        }
    }
});

test('every workbench color is a hex color, for every kind of theme', () => {
    for (const [label, theme] of sampleThemes()) {
        const colors = toWorkbenchColors(theme);
        assert.ok(Object.keys(colors).length > 300, label);
        for (const [id, value] of Object.entries(colors)) {
            assert.match(id, /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)*$/);
            assert.match(value, HEX, `${label}: ${id}`);
        }
        // Monaco rejects the whole theme unless these two are plain 6 or 8 digit hex; the surfaces must not show through.
        for (const id of ['editor.background', 'editor.foreground', 'sideBar.background', 'panel.background', 'terminal.background', 'menu.background']) {
            assert.match(colors[id], OPAQUE_HEX, `${label}: ${id}`);
        }
    }
});

test('workbench colors cover the whole IDE', () => {
    const colors = toWorkbenchColors(BUILTIN_THEMES['pit-lane']);
    const required = [
        'foreground', 'focusBorder', 'errorForeground', 'descriptionForeground', 'disabledForeground', 'icon.foreground', 'selection.background',
        'editor.background', 'editor.foreground', 'editorGutter.background', 'editorLineNumber.foreground', 'editorLineNumber.activeForeground',
        'editor.selectionBackground', 'editor.inactiveSelectionBackground', 'editorCursor.foreground', 'editor.lineHighlightBackground',
        'sideBar.background', 'sideBar.foreground', 'sideBarSectionHeader.background', 'activityBar.background', 'activityBar.foreground',
        'statusBar.background', 'statusBar.foreground', 'titleBar.activeBackground', 'titleBar.activeForeground', 'panel.background', 'panel.border',
        'editorGroupHeader.tabsBackground', 'tab.activeBackground', 'tab.activeForeground', 'tab.inactiveBackground', 'tab.inactiveForeground', 'tab.border',
        'list.hoverBackground', 'list.activeSelectionBackground', 'list.activeSelectionForeground', 'list.inactiveSelectionBackground',
        'list.inactiveSelectionForeground', 'list.focusBackground', 'list.focusOutline',
        'input.background', 'input.foreground', 'input.border', 'input.placeholderForeground', 'dropdown.background', 'dropdown.foreground', 'dropdown.border',
        'button.background', 'button.foreground', 'button.hoverBackground', 'button.secondaryBackground', 'button.secondaryForeground',
        'button.secondaryHoverBackground', 'badge.background', 'badge.foreground', 'activityBarBadge.background', 'activityBarBadge.foreground',
        'scrollbar.shadow', 'scrollbarSlider.background', 'scrollbarSlider.hoverBackground', 'scrollbarSlider.activeBackground',
        'menu.background', 'menu.foreground', 'menu.selectionBackground', 'menu.selectionForeground',
        'notifications.background', 'notifications.foreground', 'notifications.border',
        'quickInput.background', 'quickInput.foreground', 'quickInputList.focusBackground',
        'editorWidget.background', 'editorWidget.border', 'editorHoverWidget.background', 'editorHoverWidget.border', 'editorSuggestWidget.background',
        'terminal.background', 'terminal.foreground', 'textLink.foreground', 'textLink.activeForeground',
        'diffEditor.insertedTextBackground', 'diffEditor.removedTextBackground', 'diffEditor.insertedLineBackground', 'diffEditor.removedLineBackground',
        'editorError.foreground', 'editorWarning.foreground', 'editorInfo.foreground',
        'gitDecoration.addedResourceForeground', 'gitDecoration.modifiedResourceForeground', 'gitDecoration.deletedResourceForeground',
        'gitDecoration.untrackedResourceForeground', 'gitDecoration.ignoredResourceForeground', 'gitDecoration.conflictingResourceForeground'
    ];
    for (const name of ['Black', 'Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan', 'White']) {
        required.push(`terminal.ansi${name}`, `terminal.ansiBright${name}`);
    }
    assert.deepEqual(required.filter(id => !(id in colors)), []);

    assert.equal(colors['editor.background'], '#0a1424');
    assert.equal(colors['editor.foreground'], '#e4ecf7');
    assert.equal(colors['sideBar.background'], '#101d33');
    // Buttons are filled with the text color; the accent is for focus, links and selection.
    assert.equal(colors['button.background'], '#e4ecf7');
    assert.equal(colors['button.foreground'], '#0a1424');
    assert.equal(colors['focusBorder'], '#2f8fff');
    assert.equal(colors['editor.selectionBackground'], '#2f8fff44');
    assert.equal(colors['errorForeground'], '#ff5a5a');
    assert.equal(colors['editorWarning.foreground'], '#ff8a1f');
    assert.equal(colors['terminal.ansiRed'], '#ff5a5a');
    assert.equal(colors['terminal.ansiGreen'], '#3ecf7a');
    assert.equal(colors['terminal.ansiYellow'], '#ff8a1f');
});

test('text in the workbench is readable on the layer it sits on', () => {
    const pairs: [string, string][] = [
        ['foreground', 'editor.background'], ['editor.foreground', 'editor.background'], ['sideBar.foreground', 'sideBar.background'],
        ['activityBar.foreground', 'activityBar.background'], ['statusBar.foreground', 'statusBar.background'],
        ['titleBar.activeForeground', 'titleBar.activeBackground'], ['tab.activeForeground', 'tab.activeBackground'],
        ['panelTitle.activeForeground', 'panel.background'], ['input.foreground', 'input.background'], ['dropdown.foreground', 'dropdown.background'],
        ['menu.foreground', 'menu.background'], ['notifications.foreground', 'notifications.background'], ['quickInput.foreground', 'quickInput.background'],
        ['editorWidget.foreground', 'editorWidget.background'], ['editorHoverWidget.foreground', 'editorHoverWidget.background'],
        ['editorSuggestWidget.foreground', 'editorSuggestWidget.background'], ['button.foreground', 'button.background'],
        ['button.foreground', 'button.hoverBackground'], ['button.secondaryForeground', 'button.secondaryBackground'],
        ['button.secondaryForeground', 'button.secondaryHoverBackground'], ['badge.foreground', 'badge.background'],
        ['activityBarBadge.foreground', 'activityBarBadge.background'], ['statusBarItem.errorForeground', 'statusBarItem.errorBackground'],
        ['statusBarItem.warningForeground', 'statusBarItem.warningBackground'], ['statusBarItem.remoteForeground', 'statusBarItem.remoteBackground'],
        ['warningForeground', 'warningBackground'], ['terminal.foreground', 'terminal.background'],
        ['textLink.foreground', 'editor.background'], ['textLink.foreground', 'sideBar.background'],
        ['inputValidation.errorForeground', 'inputValidation.errorBackground'], ['inputValidation.warningForeground', 'inputValidation.warningBackground'],
        ['inputValidation.infoForeground', 'inputValidation.infoBackground'],
        ['gitDecoration.addedResourceForeground', 'sideBar.background'], ['gitDecoration.modifiedResourceForeground', 'sideBar.background'],
        ['gitDecoration.deletedResourceForeground', 'sideBar.background'], ['gitDecoration.untrackedResourceForeground', 'sideBar.background'],
        ['gitDecoration.renamedResourceForeground', 'sideBar.background'], ['gitDecoration.conflictingResourceForeground', 'sideBar.background'],
        ['list.errorForeground', 'sideBar.background'], ['list.warningForeground', 'sideBar.background']
    ];
    for (const name of ['Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan']) {
        pairs.push([`terminal.ansi${name}`, 'terminal.background'], [`terminal.ansiBright${name}`, 'terminal.background']);
    }
    // Selected and hovered rows are see-through washes over the side bar.
    const rows: [string, string][] = [
        ['list.activeSelectionForeground', 'list.activeSelectionBackground'], ['list.inactiveSelectionForeground', 'list.inactiveSelectionBackground'],
        ['list.hoverForeground', 'list.hoverBackground'], ['list.focusForeground', 'list.focusBackground'],
        ['menu.selectionForeground', 'menu.selectionBackground'], ['quickInputList.focusForeground', 'quickInputList.focusBackground']
    ];
    for (const id of BUILTIN_THEME_IDS) {
        const colors = toWorkbenchColors(BUILTIN_THEMES[id]);
        for (const [foreground, layer] of pairs) {
            const ratio = workbenchContrast(colors, foreground, layer);
            assert.ok(ratio >= 4.5, `${id}: ${foreground} on ${layer} is ${ratio.toFixed(2)}`);
        }
        for (const [foreground, wash] of rows) {
            const row = blend(colors[wash], colors['sideBar.background']);
            const ratio = contrastRatio(colors[foreground], row);
            assert.ok(ratio >= 4.5, `${id}: ${foreground} on ${wash} is ${ratio.toFixed(2)}`);
        }
        for (const [foreground, layer] of [['descriptionForeground', 'sideBar.background'], ['tab.inactiveForeground', 'tab.inactiveBackground'],
            ['editorLineNumber.foreground', 'editor.background'], ['terminal.ansiBrightBlack', 'terminal.background'], ['focusBorder', 'editor.background']]) {
            const ratio = workbenchContrast(colors, foreground, layer);
            assert.ok(ratio >= 3, `${id}: ${foreground} on ${layer} is ${ratio.toFixed(2)}`);
        }
    }
});

test('colors that are nudged for readability are readable on any theme', () => {
    const pairs: [string, string][] = [
        ['textLink.foreground', 'editor.background'], ['textLink.foreground', 'sideBar.background'],
        ['button.foreground', 'button.background'], ['button.foreground', 'button.hoverBackground'], ['badge.foreground', 'badge.background'],
        ['warningForeground', 'warningBackground'], ['statusBarItem.errorForeground', 'statusBarItem.errorBackground'],
        ['statusBarItem.warningForeground', 'statusBarItem.warningBackground'], ['statusBarItem.remoteForeground', 'statusBarItem.remoteBackground'],
        ['gitDecoration.addedResourceForeground', 'sideBar.background'], ['gitDecoration.modifiedResourceForeground', 'sideBar.background'],
        ['gitDecoration.deletedResourceForeground', 'sideBar.background'], ['gitDecoration.untrackedResourceForeground', 'sideBar.background'],
        ['gitDecoration.renamedResourceForeground', 'sideBar.background'], ['gitDecoration.conflictingResourceForeground', 'sideBar.background'],
        ['list.errorForeground', 'sideBar.background'], ['list.warningForeground', 'sideBar.background'], ['editorInfo.foreground', 'editor.background']
    ];
    for (const name of ['Red', 'Green', 'Yellow', 'Blue', 'Magenta', 'Cyan']) {
        pairs.push([`terminal.ansi${name}`, 'terminal.background'], [`terminal.ansiBright${name}`, 'terminal.background']);
    }
    const harsh = parsed({
        name: 'Harsh', base: 'dark',
        ui: { background: '#30343c', surface: '#3a3f48', text: '#b0b4bc', accent: '#5a5f6a', success: '#3d5a40', warning: '#5a5030', error: '#6a3030' }
    });
    for (const [label, theme] of [...sampleThemes(), ['harsh', harsh] as [string, LockerTheme]]) {
        const colors = toWorkbenchColors(theme);
        for (const [foreground, layer] of pairs) {
            const ratio = workbenchContrast(colors, foreground, layer);
            assert.ok(ratio >= 4.5, `${label}: ${foreground} on ${layer} is ${ratio.toFixed(2)}`);
        }
        for (const id of ['editorLineNumber.foreground', 'disabledForeground', 'gitDecoration.ignoredResourceForeground']) {
            for (const layer of ['editor.background', 'sideBar.background']) {
                const ratio = workbenchContrast(colors, id, layer);
                assert.ok(ratio >= 3, `${label}: ${id} on ${layer} is ${ratio.toFixed(2)}`);
            }
        }
    }
});

test('token rules cover the usual scopes and are well formed', () => {
    const rules = toTokenColors(BUILTIN_THEMES['midnight-lab']);
    assert.ok(rules.length >= 20);
    const colorOf = new Map<string, string | undefined>();
    const styleOf = new Map<string, string | undefined>();
    for (const rule of rules) {
        assert.ok(rule.name, 'every rule has a name');
        assert.ok(Array.isArray(rule.scope) && rule.scope.length > 0, rule.name);
        assert.ok(rule.settings.foreground !== undefined || rule.settings.fontStyle !== undefined, rule.name);
        assert.deepEqual(Object.keys(rule.settings).filter(key => key !== 'foreground' && key !== 'fontStyle'), [], rule.name);
        if (rule.settings.fontStyle !== undefined) {
            assert.match(rule.settings.fontStyle, /^(italic|bold|underline|strikethrough)$/, rule.name);
        }
        for (const scope of rule.scope) {
            assert.match(scope, /^[a-z][a-z0-9_.-]*( [a-z][a-z0-9_.-]*)*$/, rule.name);
            assert.equal(colorOf.has(scope), false, `scope "${scope}" is listed twice`);
            colorOf.set(scope, rule.settings.foreground);
            styleOf.set(scope, rule.settings.fontStyle);
        }
    }
    const { code, ui } = BUILTIN_THEMES['midnight-lab'];
    const expected: [string, string][] = [
        ['comment', code.comment], ['punctuation.definition.comment', code.comment],
        ['string', code.string], ['punctuation.definition.string', code.string],
        ['constant.numeric', code.number], ['constant.language', code.number], ['constant.character.escape', code.number],
        ['keyword', code.keyword], ['keyword.control', code.keyword], ['keyword.operator', code.keyword], ['storage', code.keyword],
        ['storage.type', code.keyword], ['storage.modifier', code.keyword],
        ['entity.name.function', code.function], ['support.function', code.function], ['meta.function-call.generic', code.function],
        ['entity.name.type', code.type], ['entity.name.class', code.type], ['support.type', code.type], ['support.class', code.type],
        ['entity.other.inherited-class', code.type], ['storage.type.java', code.type], ['storage.type.primitive', code.type],
        ['variable', code.variable], ['variable.parameter', code.variable], ['variable.other.property', code.variable], ['meta.object-literal.key', code.variable],
        ['variable.language', code.keyword],
        ['support.type.property-name', code.function],
        ['entity.name.tag', code.keyword], ['entity.other.attribute-name', code.type], ['punctuation.definition.tag', ui.muted],
        ['punctuation.separator', ui.text], ['punctuation.terminator', ui.text], ['meta.brace', ui.text],
        ['markup.heading', code.function], ['markup.bold', code.number], ['markup.italic', code.keyword], ['markup.inline.raw', code.string],
        ['markup.quote', code.comment], ['markup.underline.link', code.function],
        ['markup.inserted', ui.success], ['markup.deleted', ui.error], ['markup.changed', ui.warning],
        ['invalid', ui.error], ['invalid.illegal', ui.error], ['invalid.deprecated', ui.muted]
    ];
    for (const [scope, color] of expected) {
        assert.equal(colorOf.get(scope), color, scope);
    }
    assert.equal(styleOf.get('comment'), 'italic');
    assert.equal(styleOf.get('markup.heading'), 'bold');
    assert.equal(styleOf.get('markup.bold'), 'bold');
    assert.equal(styleOf.get('markup.italic'), 'italic');
    assert.equal(styleOf.get('markup.strikethrough'), 'strikethrough');
    assert.equal(colorOf.get('markup.strikethrough'), undefined);
    assert.equal(styleOf.get('keyword'), undefined);
});

test('token rules use only the colors of the theme', () => {
    for (const id of BUILTIN_THEME_IDS) {
        const theme = BUILTIN_THEMES[id];
        const allowed = new Set([...Object.values(theme.code), theme.ui.text, theme.ui.muted, theme.ui.success, theme.ui.warning, theme.ui.error]);
        const used = new Set<string>();
        for (const rule of toTokenColors(theme)) {
            if (rule.settings.foreground !== undefined) {
                assert.ok(allowed.has(rule.settings.foreground), `${id}: "${rule.name}" uses ${rule.settings.foreground}`);
                used.add(rule.settings.foreground);
            }
        }
        for (const color of Object.values(theme.code)) {
            assert.ok(used.has(color), `${id}: ${color} is never used`);
        }
    }
});

test('token colors are opaque, because Monaco drops alpha', () => {
    for (const [label, theme] of sampleThemes()) {
        for (const rule of toTokenColors(theme)) {
            if (rule.settings.foreground !== undefined) {
                assert.match(rule.settings.foreground, OPAQUE_HEX, `${label}: ${rule.name}`);
            }
        }
    }
    const faded = cloneTheme(BUILTIN_THEMES.paper);
    faded.ui.background = '#ffffff';
    faded.code.comment = '#00000080';
    const comment = toTokenColors(faded).find(rule => rule.name === 'Comments and docstrings');
    assert.equal(comment?.settings.foreground, '#7f7f7f');
});

test('toVsCodeTheme has the shape of a VS Code color theme', () => {
    for (const id of BUILTIN_THEME_IDS) {
        const theme = BUILTIN_THEMES[id];
        const vscode = toVsCodeTheme(theme);
        assert.deepEqual(Object.keys(vscode), ['name', 'type', 'colors', 'tokenColors']);
        assert.equal(vscode.name, theme.name);
        assert.equal(vscode.type, theme.base);
        assert.deepEqual(vscode.colors, toWorkbenchColors(theme));
        assert.deepEqual(vscode.tokenColors, toTokenColors(theme));
        assert.deepEqual(JSON.parse(JSON.stringify(vscode)), vscode);
    }
    assert.equal(toVsCodeTheme(BUILTIN_THEMES.paper).type, 'light');
    assert.equal(toVsCodeTheme(BUILTIN_THEMES['pixel-grove']).type, 'dark');
});

test('a theme that mislabels its base is still converted for the colors it really has', () => {
    const pairs: [string, string][] = [
        ['input.foreground', 'input.background'], ['menu.foreground', 'menu.background'], ['notifications.foreground', 'notifications.background'],
        ['quickInput.foreground', 'quickInput.background'], ['editorWidget.foreground', 'editorWidget.background'],
        ['button.secondaryForeground', 'button.secondaryBackground'], ['sideBar.foreground', 'sideBar.background'], ['terminal.foreground', 'terminal.background']
    ];
    for (const [label, theme] of sampleThemes().filter(([name]) => name.startsWith('mislabeled'))) {
        const vscode = toVsCodeTheme(theme);
        assert.equal(vscode.type, label === 'mislabeled dark' ? 'dark' : 'light');
        assert.notEqual(vscode.type, theme.base);
        for (const [foreground, layer] of pairs) {
            const ratio = workbenchContrast(vscode.colors, foreground, layer);
            assert.ok(ratio >= 4.5, `${label}: ${foreground} on ${layer} is ${ratio.toFixed(2)}`);
        }
    }
});

test('converting a theme does not change it', () => {
    for (const id of BUILTIN_THEME_IDS) {
        const theme = cloneTheme(BUILTIN_THEMES[id]);
        toCssVariables(theme);
        toVsCodeTheme(theme);
        assert.deepEqual(theme, BUILTIN_THEMES[id]);
    }
});
