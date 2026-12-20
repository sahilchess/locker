// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkContrast } from '../src/common/theme-contrast.js';
import { cloneTheme } from '../src/common/theme-io.js';
import { BUILTIN_THEMES } from '../src/common/theme-presets.js';
import { LockerTheme } from '../src/common/theme-types.js';

function blackOnWhite(): LockerTheme {
    const theme = cloneTheme(BUILTIN_THEMES.paper);
    for (const key of ['background', 'surface'] as const) {
        theme.ui[key] = '#ffffff';
    }
    for (const key of ['text', 'muted', 'accent', 'success', 'warning', 'error'] as const) {
        theme.ui[key] = '#000000';
    }
    theme.chat = { userBubble: '#ffffff', aiBubble: '#ffffff', thinking: '#ffffff' };
    for (const key of Object.keys(theme.code) as (keyof LockerTheme['code'])[]) {
        theme.code[key] = '#000000';
    }
    return theme;
}

function find(theme: LockerTheme, pair: string): { ratio: number, required: number, ok: boolean } {
    const check = checkContrast(theme).find(candidate => candidate.pair === pair);
    if (!check) {
        assert.fail(`no check for "${pair}"`);
    }
    return check;
}

test('checks the pairs that matter, with the right thresholds', () => {
    const checks = checkContrast(blackOnWhite());
    assert.deepEqual(checks.map(check => `${check.pair} >= ${check.required}`), [
        'ui.text on ui.background >= 4.5',
        'ui.text on ui.surface >= 4.5',
        'ui.muted on ui.background >= 3',
        'ui.muted on ui.surface >= 3',
        'ui.accent on ui.background >= 3',
        'ui.success on ui.background >= 3',
        'ui.warning on ui.background >= 3',
        'ui.error on ui.background >= 3',
        'code.keyword on ui.background >= 4.5',
        'code.string on ui.background >= 4.5',
        'code.comment on ui.background >= 4.5',
        'code.function on ui.background >= 4.5',
        'code.type on ui.background >= 4.5',
        'code.number on ui.background >= 4.5',
        'code.variable on ui.background >= 4.5',
        'ui.text on chat.userBubble >= 4.5',
        'ui.text on chat.aiBubble >= 4.5',
        'ui.text on chat.thinking >= 4.5',
        'ui.muted on chat.thinking >= 3'
    ]);
    for (const check of checks) {
        assert.equal(check.ratio, 21, check.pair);
        assert.equal(check.ok, true, check.pair);
        assert.equal(check.pair, `${check.foreground} on ${check.background}`);
    }
});

test('flags exactly the pairs that fall short', () => {
    const theme = blackOnWhite();
    theme.ui.text = '#777777';
    theme.ui.muted = '#959595';
    theme.code.comment = '#767676';
    theme.chat.userBubble = '#000000';
    const failing = checkContrast(theme).filter(check => !check.ok).map(check => check.pair);
    assert.deepEqual(failing, [
        'ui.text on ui.background', 'ui.text on ui.surface', 'ui.muted on ui.background', 'ui.muted on ui.surface',
        'ui.text on chat.aiBubble', 'ui.text on chat.thinking', 'ui.muted on chat.thinking'
    ]);
    // #777777 on white is 4.478: reported rounded down, never as a passing 4.5.
    assert.equal(find(theme, 'ui.text on ui.background').ratio, 4.47);
    assert.equal(find(theme, 'code.comment on ui.background').ratio, 4.54);
    assert.equal(find(theme, 'code.comment on ui.background').ok, true);
    assert.equal(find(theme, 'ui.text on chat.userBubble').ok, true);
});

test('measures see-through colors on the layer they are drawn on', () => {
    const theme = blackOnWhite();
    theme.ui.text = '#00000080';
    // 50% black over white is #7f7f7f, which is 4.004:1 on white.
    assert.equal(find(theme, 'ui.text on ui.background').ratio, 4);
    theme.ui.text = '#000000';
    theme.chat.userBubble = '#000000cc';
    assert.equal(find(theme, 'ui.text on chat.userBubble').ok, false);
    theme.base = 'dark';
    theme.ui.background = '#ffffff00';
    assert.equal(find(theme, 'ui.text on ui.background').ratio, 1);
});
