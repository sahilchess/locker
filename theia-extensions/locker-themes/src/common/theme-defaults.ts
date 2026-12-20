// SPDX-License-Identifier: MIT

import { blend, contrastRatio, ensureContrast, mix, withAlpha } from './color-utils.js';
import { BUILTIN_THEMES } from './theme-presets.js';
import { CODE_COLOR_KEYS, LockerTheme, LockerThemeChat, LockerThemeCode, LockerThemeFonts, LockerThemeInput, LockerThemeUi } from './theme-types.js';

export const DEFAULT_FONTS: Readonly<LockerThemeFonts> = BUILTIN_THEMES['midnight-lab'].fonts;
export const DEFAULT_RADIUS = 10;
const AA = 4.5;

/** `tint` laid over `surface` at `amount`, unless that would make `text` hard to read on it. */
function tintedSurface(surface: string, tint: string, amount: number, text: string): string {
    const tinted = mix(surface, blend(tint, surface), amount);
    return contrastRatio(text, tinted) >= AA ? tinted : surface;
}

/**
 * Fills in everything a theme leaves out. Starting colors come from the built-in theme for the same `base`
 * (Midnight Lab or Paper); the rest is derived from the colors the theme does set, and nudged until it is readable
 * on the theme's own background. Expects already-validated values: use `parseTheme` for untrusted input.
 */
export function resolveTheme(input: LockerThemeInput): LockerTheme {
    const seed = BUILTIN_THEMES[input.base === 'light' ? 'paper' : 'midnight-lab'];
    const given: Partial<LockerThemeUi> = input.ui ?? {};
    const fonts: Partial<LockerThemeFonts> = input.fonts ?? {};

    const background = given.background ?? seed.ui.background;
    // Colors may be see-through, so contrast is always measured on what would really be drawn.
    const canvas = blend(background, input.base === 'light' ? '#ffffff' : '#000000');
    const text = given.text ?? ensureContrast(seed.ui.text, canvas, 7);
    const solidText = blend(text, canvas);
    const surface = given.surface ?? mix(canvas, solidText, 0.05);
    const solidSurface = blend(surface, canvas);
    const accent = given.accent ?? ensureContrast(seed.ui.accent, canvas, 3);

    const ui: LockerThemeUi = {
        accent,
        background,
        surface,
        text,
        muted: given.muted ?? ensureContrast(mix(solidText, canvas, 0.4), canvas, AA),
        border: given.border ?? mix(canvas, solidText, 0.16),
        success: given.success ?? ensureContrast(seed.ui.success, canvas, AA),
        warning: given.warning ?? ensureContrast(seed.ui.warning, canvas, AA),
        error: given.error ?? ensureContrast(seed.ui.error, canvas, AA),
        selection: given.selection ?? withAlpha(accent, 1 / 3),
        radius: given.radius ?? DEFAULT_RADIUS,
        density: given.density ?? 'cozy'
    };

    const chat: LockerThemeChat = {
        userBubble: input.chat?.userBubble ?? tintedSurface(solidSurface, accent, 0.2, solidText),
        aiBubble: input.chat?.aiBubble ?? surface,
        thinking: input.chat?.thinking ?? tintedSurface(solidSurface, accent, 0.07, solidText)
    };

    const code = {} as LockerThemeCode;
    for (const key of CODE_COLOR_KEYS) {
        code[key] = input.code?.[key] ?? (key === 'variable' ? text : ensureContrast(seed.code[key], canvas, AA));
    }

    return {
        name: input.name,
        base: input.base,
        version: 1,
        ui,
        chat,
        code,
        fonts: {
            ui: fonts.ui ?? DEFAULT_FONTS.ui,
            code: fonts.code ?? DEFAULT_FONTS.code,
            uiSize: fonts.uiSize ?? DEFAULT_FONTS.uiSize,
            codeSize: fonts.codeSize ?? DEFAULT_FONTS.codeSize,
            lineHeight: fonts.lineHeight ?? DEFAULT_FONTS.lineHeight,
            ligatures: fonts.ligatures ?? DEFAULT_FONTS.ligatures
        }
    };
}
