// SPDX-License-Identifier: MIT

import { isDarkTheme } from './theme-palette.js';
import { TokenColorRule, toTokenColors } from './theme-token-colors.js';
import { LockerTheme, ThemeBase } from './theme-types.js';
import { toWorkbenchColors } from './theme-workbench-colors.js';

export { codeFontFamily, densityScale, fontStack, NON_COLOR_CSS_VARIABLES, toCssVariables, uiFontFamily } from './theme-css-variables.js';
export { toTokenColors } from './theme-token-colors.js';
export type { TokenColorRule } from './theme-token-colors.js';
export { toWorkbenchColors } from './theme-workbench-colors.js';

/** The shape of a VS Code color-theme JSON file. */
export interface VsCodeTheme {
    name: string;
    type: ThemeBase;
    colors: Record<string, string>;
    tokenColors: TokenColorRule[];
}

/**
 * The whole theme as a VS Code color theme: workbench colors plus syntax colors. `type` follows the actual colors
 * (see `isDarkTheme`), so it can differ from `base` when a theme mislabels itself.
 */
export function toVsCodeTheme(theme: LockerTheme): VsCodeTheme {
    return {
        name: theme.name,
        type: isDarkTheme(theme) ? 'dark' : 'light',
        colors: toWorkbenchColors(theme),
        tokenColors: toTokenColors(theme)
    };
}
