// SPDX-License-Identifier: MIT

import { CHAT_COLOR_KEYS, CODE_COLOR_KEYS, LockerTheme, UI_COLOR_KEYS } from './theme-types.js';
import { parseThemeJson, ParseThemeResult } from './theme-validate.js';

function pick<T, K extends keyof T>(source: T, keys: readonly K[]): Pick<T, K> {
    const result = {} as Pick<T, K>;
    for (const key of keys) {
        result[key] = source[key];
    }
    return result;
}

/** A deep copy with exactly the known fields, in the order they are written to a file. */
export function cloneTheme(theme: LockerTheme): LockerTheme {
    return {
        name: theme.name,
        base: theme.base,
        version: 1,
        ui: pick(theme.ui, [...UI_COLOR_KEYS, 'radius', 'density']),
        chat: pick(theme.chat, CHAT_COLOR_KEYS),
        code: pick(theme.code, CODE_COLOR_KEYS),
        fonts: pick(theme.fonts, ['ui', 'code', 'uiSize', 'codeSize', 'lineHeight', 'ligatures'])
    };
}

/** The contents of a `.lockertheme.json` file: indented JSON with a stable key order and a final newline. */
export function exportTheme(theme: LockerTheme): string {
    return JSON.stringify(cloneTheme(theme), undefined, 2) + '\n';
}

/** Reads back what `exportTheme` wrote, or any hand-written theme file. Validates everything: see `parseTheme`. */
export function importTheme(text: string): ParseThemeResult {
    return parseThemeJson(text);
}

const MAX_SLUG_LENGTH = 48;

/**
 * Turns a theme name into an id / file name stem: lowercase letters, digits and single dashes, e.g.
 * "Pit Lane" becomes `pit-lane`. Never empty: a name with nothing usable becomes `theme`.
 */
export function slugify(name: string): string {
    const slug = String(name)
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, MAX_SLUG_LENGTH)
        .replace(/^-+|-+$/g, '');
    return slug || 'theme';
}
