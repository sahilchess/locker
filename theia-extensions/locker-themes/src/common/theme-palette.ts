// SPDX-License-Identifier: MIT

import { blend, contrastRatio, ensureContrast, formatHex, lighten, mix, readableOn, relativeLuminance, toRgba, withAlpha } from './color-utils.js';
import { LockerTheme } from './theme-types.js';

/** The theme's colors plus the in-between shades the UI needs. Opaque unless a field says otherwise. */
export interface ThemePalette {
    isDark: boolean;
    background: string;
    surface: string;
    /** Menus, popups and inputs. Lighter than `surface` in a dark theme, close to white in a light one. */
    raised: string;
    text: string;
    muted: string;
    /** Between `text` and `muted`: status bar text, icons. */
    subtle: string;
    /** Below `muted` but still legible (3:1): line numbers, disabled and ignored things. */
    faint: string;
    /** As given by the theme, so it may be see-through. */
    border: string;
    accent: string;
    accentHover: string;
    accentActive: string;
    /** Label color on top of `accent`. */
    accentText: string;
    /** The darker of `background` and `text`: the dark label color for bright fills. */
    darkInk: string;
    /** See-through accent wash for selected rows and drop targets. */
    accentSoft: string;
    /**
     * Fill of primary buttons: the text color, so a button reads as the most important thing on screen without
     * painting it in the accent. The accent stays for focus, links, selection and progress.
     */
    primary: string;
    /** Label color on top of `primary`. */
    primaryText: string;
    primaryHover: string;
    /** The open tab: a shade away from `background`, toward the text. */
    tabActive: string;
    /** The accent, nudged until it is readable as text on `background` and `surface`. */
    link: string;
    /** See-through overlays for hovered and pressed rows, usable on any layer. */
    hover: string;
    active: string;
    success: string;
    warning: string;
    error: string;
    info: string;
    /** As given by the theme, usually see-through. */
    selection: string;
    shadow: string;
}

/** Label color for text drawn on a filled shape such as a button or badge. */
export function labelOn(palette: Pick<ThemePalette, 'darkInk'>, fill: string): string {
    return readableOn(fill, ['#ffffff', palette.darkInk]);
}

/** Re-serializes a color, so nothing but a real hex color can ever reach CSS. Throws on anything else. */
export function canonicalHex(color: string): string {
    return formatHex(toRgba(color));
}

/**
 * Whether the theme draws light text on a dark background. The colors decide, not `base`: a theme that says "light"
 * but is dark would otherwise get light-theme shades and defaults under its dark colors. `base` only breaks a tie.
 */
export function isDarkTheme(theme: LockerTheme): boolean {
    const background = blend(theme.ui.background, theme.base === 'light' ? '#ffffff' : '#000000');
    const difference = relativeLuminance(blend(theme.ui.text, background)) - relativeLuminance(background);
    return difference === 0 ? theme.base !== 'light' : difference > 0;
}

export function derivePalette(theme: LockerTheme): ThemePalette {
    const isDark = isDarkTheme(theme);
    const background = blend(theme.ui.background, theme.base === 'light' ? '#ffffff' : '#000000');
    const surface = blend(theme.ui.surface, background);
    const text = blend(theme.ui.text, background);
    const muted = blend(theme.ui.muted, background);
    const accent = blend(theme.ui.accent, background);

    const darkInk = isDark ? background : text;
    const accentText = labelOn({ darkInk }, accent);
    // Hover and pressed states move away from the label color, so the label only gets easier to read.
    const awayFromLabel = contrastRatio('#ffffff', accentText) < contrastRatio('#000000', accentText) ? '#000000' : '#ffffff';

    return {
        isDark,
        background,
        surface,
        raised: isDark ? mix(surface, text, 0.06) : lighten(background, 0.5),
        text,
        muted,
        subtle: mix(text, muted, 0.5),
        faint: ensureContrast(ensureContrast(mix(muted, background, 0.3), background, 3), surface, 3),
        border: canonicalHex(theme.ui.border),
        accent,
        accentHover: mix(accent, awayFromLabel, 0.12),
        accentActive: mix(accent, awayFromLabel, 0.22),
        accentText,
        darkInk,
        accentSoft: withAlpha(accent, 0.2),
        primary: text,
        primaryText: ensureContrast(background, text, 4.5),
        primaryHover: mix(text, background, 0.14),
        tabActive: mix(background, text, 0.06),
        link: ensureContrast(ensureContrast(accent, background, 4.5), surface, 4.5),
        hover: withAlpha(text, 0.07),
        active: withAlpha(text, 0.12),
        success: blend(theme.ui.success, background),
        warning: blend(theme.ui.warning, background),
        error: blend(theme.ui.error, background),
        info: ensureContrast(isDark ? '#4aa3ff' : '#0b65c2', background, 4.5),
        selection: canonicalHex(theme.ui.selection),
        shadow: isDark ? '#00000080' : '#00000029'
    };
}
