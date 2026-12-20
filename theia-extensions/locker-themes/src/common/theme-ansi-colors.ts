// SPDX-License-Identifier: MIT

import { ensureContrast, lighten, mix } from './color-utils.js';
import { ThemePalette } from './theme-palette.js';

/**
 * The 16 terminal colors. Red, green and yellow are the theme's error, success and warning; the other hues are fixed
 * and only nudged until they are readable on the theme's background. "Bright" moves toward the text color, which is
 * lighter in a dark theme and darker in a light one, so bright output stays readable in both.
 */
export function toAnsiColors(palette: ThemePalette): Record<string, string> {
    const { background, text, isDark } = palette;
    const readable = (color: string): string => ensureContrast(color, background, 4.5);
    const bright = (color: string): string => readable(mix(color, text, 0.3));
    const hues: Record<string, string> = {
        Red: readable(palette.error),
        Green: readable(palette.success),
        Yellow: readable(palette.warning),
        Blue: palette.info,
        Magenta: readable(isDark ? '#c586f0' : '#8f3fbf'),
        Cyan: readable(isDark ? '#4cc9d8' : '#0f7b8a')
    };
    const colors: Record<string, string> = {
        // "Black" and "white" keep their roles rather than their names: the dim end and the text end of the scale.
        'terminal.ansiBlack': isDark ? mix(background, text, 0.2) : text,
        'terminal.ansiBrightBlack': palette.muted,
        'terminal.ansiWhite': isDark ? mix(text, background, 0.15) : mix(text, background, 0.3),
        'terminal.ansiBrightWhite': isDark ? lighten(text, 0.5) : mix(text, background, 0.5)
    };
    for (const name of Object.keys(hues)) {
        colors[`terminal.ansi${name}`] = hues[name];
        colors[`terminal.ansiBright${name}`] = bright(hues[name]);
    }
    return colors;
}
