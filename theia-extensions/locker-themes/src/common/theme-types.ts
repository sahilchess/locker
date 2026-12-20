// SPDX-License-Identifier: MIT

export type ThemeBase = 'dark' | 'light';
export type ThemeDensity = 'compact' | 'cozy' | 'roomy';

/** The only file format version so far. */
export const THEME_FORMAT_VERSION = 1;

/** All colors are `#rgb`, `#rrggbb` or `#rrggbbaa` in a file, and lowercase `#rrggbb`/`#rrggbbaa` once parsed. */
export interface LockerThemeUi {
    accent: string;
    /** The main canvas: editor and chat. */
    background: string;
    /** Panels around the canvas: side bar, tabs, status bar. */
    surface: string;
    text: string;
    muted: string;
    border: string;
    success: string;
    warning: string;
    error: string;
    /** Text selection. Usually see-through. */
    selection: string;
    /** Corner radius in px, 0-24. */
    radius: number;
    density: ThemeDensity;
}

export interface LockerThemeChat {
    userBubble: string;
    aiBubble: string;
    thinking: string;
}

export interface LockerThemeCode {
    keyword: string;
    string: string;
    comment: string;
    function: string;
    type: string;
    number: string;
    variable: string;
}

export interface LockerThemeFonts {
    /** Font family names: letters, digits, spaces, `-` and `_` only. */
    ui: string;
    code: string;
    /** Font sizes in px, 8-32. */
    uiSize: number;
    codeSize: number;
    /** Unitless multiplier, 1-2.5. */
    lineHeight: number;
    ligatures: boolean;
}

/** A fully resolved theme: every field is present and valid. This is what `parseTheme` returns. */
export interface LockerTheme {
    name: string;
    base: ThemeBase;
    version: 1;
    ui: LockerThemeUi;
    chat: LockerThemeChat;
    code: LockerThemeCode;
    fonts: LockerThemeFonts;
}

/** What a `.lockertheme.json` file may contain. Everything left out is derived from `base` and `ui`. */
export interface LockerThemeInput {
    name: string;
    base: ThemeBase;
    version?: 1;
    ui?: Partial<LockerThemeUi>;
    chat?: Partial<LockerThemeChat>;
    code?: Partial<LockerThemeCode>;
    fonts?: Partial<LockerThemeFonts>;
}

/** The key order used when a theme is written to a file. Also the list of known keys for validation. */
export const UI_COLOR_KEYS = ['accent', 'background', 'surface', 'text', 'muted', 'border', 'success', 'warning', 'error', 'selection'] as const;
export const CHAT_COLOR_KEYS = ['userBubble', 'aiBubble', 'thinking'] as const;
export const CODE_COLOR_KEYS = ['keyword', 'string', 'comment', 'function', 'type', 'number', 'variable'] as const;
export const THEME_DENSITIES: readonly ThemeDensity[] = ['compact', 'cozy', 'roomy'];

export const THEME_LIMITS = {
    nameMaxLength: 64,
    fontNameMaxLength: 64,
    radius: { min: 0, max: 24 },
    fontSize: { min: 8, max: 32 },
    lineHeight: { min: 1, max: 2.5 },
    /** Cap for a theme file, counted in characters (64 KB of plain ASCII). */
    maxFileLength: 64 * 1024
} as const;
