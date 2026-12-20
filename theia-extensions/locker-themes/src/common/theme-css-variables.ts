// SPDX-License-Identifier: MIT

import { canonicalHex, derivePalette } from './theme-palette.js';
import { DEFAULT_FONTS, DEFAULT_RADIUS } from './theme-defaults.js';
import { CODE_COLOR_KEYS, LockerTheme, THEME_LIMITS, ThemeDensity } from './theme-types.js';
import { isSafeFontName } from './theme-validate.js';

const UI_FONT_FALLBACKS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const CODE_FONT_FALLBACKS = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", "Courier New", monospace';
// Quoting one of these would make the browser look for a font with that literal name.
const GENERIC_FAMILIES = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded'];

/**
 * A CSS `font-family` value: the family, quoted, followed by fallbacks. A name that is not a plain font name is
 * left out rather than escaped, so no input can break out of the declaration.
 */
export function fontStack(family: string, fallbacks: string): string {
    if (!isSafeFontName(family)) {
        return fallbacks;
    }
    const generic = GENERIC_FAMILIES.includes(family.toLowerCase());
    return `${generic ? family.toLowerCase() : `"${family}"`}, ${fallbacks}`;
}

export function uiFontFamily(theme: LockerTheme): string {
    return fontStack(theme.fonts.ui, UI_FONT_FALLBACKS);
}

export function codeFontFamily(theme: LockerTheme): string {
    return fontStack(theme.fonts.code, CODE_FONT_FALLBACKS);
}

/** Multiplier for paddings and gaps. */
export function densityScale(density: ThemeDensity): number {
    switch (density) {
        case 'compact': return 0.85;
        case 'roomy': return 1.2;
        default: return 1;
    }
}

/** Numbers are re-checked here because they are written into CSS as they are. */
function bounded(value: number, range: { min: number, max: number }, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.max(range.min, Math.min(range.max, value)) : fallback;
}

/**
 * CSS custom properties for Locker's own UI. Set them on the root element. Every value is either a hex color or
 * built from checked numbers and font names, so the result is safe to write into a stylesheet.
 */
export function toCssVariables(theme: LockerTheme): Record<string, string> {
    const p = derivePalette(theme);
    const radius = bounded(theme.ui.radius, THEME_LIMITS.radius, DEFAULT_RADIUS);

    const variables: Record<string, string> = {
        '--locker-accent': p.accent,
        '--locker-accent-hover': p.accentHover,
        '--locker-accent-active': p.accentActive,
        '--locker-accent-text': p.accentText,
        '--locker-accent-soft': p.accentSoft,
        '--locker-primary': p.primary,
        '--locker-primary-text': p.primaryText,
        '--locker-primary-hover': p.primaryHover,
        '--locker-link': p.link,
        '--locker-bg': p.background,
        '--locker-surface': p.surface,
        '--locker-surface-raised': p.raised,
        '--locker-text': p.text,
        '--locker-muted': p.muted,
        '--locker-border': p.border,
        '--locker-hover': p.hover,
        '--locker-active': p.active,
        '--locker-success': p.success,
        '--locker-warning': p.warning,
        '--locker-error': p.error,
        '--locker-info': p.info,
        '--locker-selection': p.selection,
        '--locker-shadow': p.shadow,
        '--locker-chat-user': canonicalHex(theme.chat.userBubble),
        '--locker-chat-ai': canonicalHex(theme.chat.aiBubble),
        '--locker-chat-thinking': canonicalHex(theme.chat.thinking)
    };
    for (const key of CODE_COLOR_KEYS) {
        variables[`--locker-code-${key}`] = canonicalHex(theme.code[key]);
    }
    return {
        ...variables,
        '--locker-radius': `${radius}px`,
        '--locker-radius-small': `${Math.round(radius * 0.6)}px`,
        '--locker-density-scale': String(densityScale(theme.ui.density)),
        '--locker-font-ui': uiFontFamily(theme),
        '--locker-font-code': codeFontFamily(theme),
        '--locker-font-size-ui': `${bounded(theme.fonts.uiSize, THEME_LIMITS.fontSize, DEFAULT_FONTS.uiSize)}px`,
        '--locker-font-size-code': `${bounded(theme.fonts.codeSize, THEME_LIMITS.fontSize, DEFAULT_FONTS.codeSize)}px`,
        '--locker-line-height': String(bounded(theme.fonts.lineHeight, THEME_LIMITS.lineHeight, DEFAULT_FONTS.lineHeight)),
        // For `font-variant-ligatures`.
        '--locker-font-ligatures': theme.fonts.ligatures === false ? 'none' : 'normal'
    };
}

/** The names of the non-color variables of `toCssVariables`. Every other variable is a hex color. */
export const NON_COLOR_CSS_VARIABLES: readonly string[] = [
    '--locker-radius', '--locker-radius-small', '--locker-density-scale', '--locker-font-ui', '--locker-font-code',
    '--locker-font-size-ui', '--locker-font-size-code', '--locker-line-height', '--locker-font-ligatures'
];
