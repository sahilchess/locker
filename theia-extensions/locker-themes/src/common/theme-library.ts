// SPDX-License-Identifier: MIT

import { slugify } from './theme-io.js';
import { isDarkTheme } from './theme-palette.js';
import { BuiltinThemeId } from './theme-presets.js';
import { LockerTheme, THEME_LIMITS } from './theme-types.js';
import { parseTheme } from './theme-validate.js';

/** User setting: the user's own themes, each one an object in the `.lockertheme.json` format. */
export const CUSTOM_THEMES_PREFERENCE = 'locker.themes.custom';
/** Setting: whether switching to another biome also switches to that biome's theme. Read by the biomes package. */
export const MATCH_BIOME_PREFERENCE = 'locker.themes.matchBiome';

const WORKBENCH_ID_PREFIX = 'locker-';
const CUSTOM_ID_PREFIX = 'custom-';

/** The id a Locker theme is registered under in the workbench, and so the value of `workbench.colorTheme`. */
export function toWorkbenchThemeId(id: string): string {
    return WORKBENCH_ID_PREFIX + id;
}

/** The Locker theme id inside a workbench theme id, or `undefined` for a theme that is not one of Locker's. */
export function fromWorkbenchThemeId(workbenchId: unknown): string | undefined {
    if (typeof workbenchId !== 'string' || !workbenchId.startsWith(WORKBENCH_ID_PREFIX) || workbenchId.length === WORKBENCH_ID_PREFIX.length) {
        return undefined;
    }
    return workbenchId.slice(WORKBENCH_ID_PREFIX.length);
}

export function isCustomThemeId(id: string): boolean {
    return id.startsWith(CUSTOM_ID_PREFIX);
}

/** The id of a custom theme: `custom-<slug of its name>`, with `-2`, `-3`… when another theme already has that id. */
export function customThemeId(name: string, taken: ReadonlySet<string>): string {
    const base = CUSTOM_ID_PREFIX + slugify(name);
    if (!taken.has(base)) {
        return base;
    }
    for (let count = 2; ; count++) {
        const candidate = `${base}-${count}`;
        if (!taken.has(candidate)) {
            return candidate;
        }
    }
}

const COPY_NUMBER = / \(\d+\)$/;

function nameKey(name: string): string {
    return name.trim().normalize('NFC').toLowerCase();
}

/**
 * `desired`, trimmed, or the first of "Name (2)", "Name (3)"… that no other theme uses. Names are compared without
 * regard to case, and a name that already ends in a number in brackets continues that series instead of growing a
 * second pair of brackets. The result never exceeds the name length limit.
 */
export function uniqueThemeName(desired: string, taken: Iterable<string>): string {
    const used = new Set<string>();
    for (const name of taken) {
        used.add(nameKey(name));
    }
    const wanted = desired.trim();
    if (!used.has(nameKey(wanted))) {
        return wanted;
    }
    const stem = wanted.replace(COPY_NUMBER, '').trim() || 'Theme';
    for (let count = 2; ; count++) {
        const suffix = ` (${count})`;
        const candidate = stem.slice(0, THEME_LIMITS.nameMaxLength - suffix.length).trimEnd() + suffix;
        if (!used.has(nameKey(candidate))) {
            return candidate;
        }
    }
}

export interface StoredTheme {
    /** Position in the stored list. */
    readonly index: number;
    readonly id: string;
    readonly theme: LockerTheme;
}

export interface StoredThemeProblem {
    /** Position in the stored list, or -1 when the list itself is the problem. */
    readonly index: number;
    /** What to call the entry in a message: its name if it has one, its position otherwise. */
    readonly label: string;
    readonly errors: readonly string[];
}

export interface StoredThemes {
    readonly themes: StoredTheme[];
    readonly problems: StoredThemeProblem[];
}

const MAX_LABEL_LENGTH = 40;

function storedLabel(item: unknown, index: number): string {
    const name = typeof item === 'object' && !!item ? (item as { name?: unknown }).name : undefined;
    if (typeof name === 'string' && name.trim().length > 0) {
        const short = name.trim().replace(/\s+/g, ' ');
        return `"${short.length > MAX_LABEL_LENGTH ? short.slice(0, MAX_LABEL_LENGTH - 3) + '...' : short}"`;
    }
    return `theme ${index + 1}`;
}

/**
 * Reads the value of the custom themes setting. Every entry goes through `parseTheme`, like a theme file; the ones
 * that fail are left out and reported. Ids follow from the names, in list order, so they are the same on every start.
 * Never throws, whatever the setting holds.
 */
export function readStoredThemes(value: unknown): StoredThemes {
    const themes: StoredTheme[] = [];
    const problems: StoredThemeProblem[] = [];
    if (value === undefined) {
        return { themes, problems };
    }
    if (!Array.isArray(value)) {
        problems.push({ index: -1, label: CUSTOM_THEMES_PREFERENCE, errors: ['must be a list of themes, like [ { "name": "My Theme", "base": "dark" } ]'] });
        return { themes, problems };
    }
    const ids = new Set<string>();
    value.forEach((item, index) => {
        const parsed = parseTheme(item);
        if (parsed.ok) {
            const id = customThemeId(parsed.theme.name, ids);
            ids.add(id);
            themes.push({ index, id, theme: parsed.theme });
        } else {
            problems.push({ index, label: storedLabel(item, index), errors: parsed.errors });
        }
    });
    return { themes, problems };
}

/** The built-in theme to fall back to when `theme` goes away: the dark default for a dark theme, the light one otherwise. */
export function fallbackThemeId(theme: LockerTheme | undefined): BuiltinThemeId {
    return theme && !isDarkTheme(theme) ? 'paper' : 'midnight-lab';
}

/**
 * The interface font sizes the workbench chrome can take. Tabs, tree rows, menus and the status bar have fixed
 * heights, so a theme's interface size is applied to them only within this range; Locker's own pages and the chat
 * use the full size.
 */
export const CHROME_FONT_SIZE = { min: 11, max: 16, fallback: 13 } as const;

export function chromeFontSize(size: number): number {
    if (typeof size !== 'number' || !Number.isFinite(size)) {
        return CHROME_FONT_SIZE.fallback;
    }
    return Math.max(CHROME_FONT_SIZE.min, Math.min(CHROME_FONT_SIZE.max, size));
}
