// SPDX-License-Identifier: MIT

import { LockerTheme, LockerThemeFonts } from './theme-types.js';

export const BUILTIN_THEME_IDS = ['graphite', 'midnight-lab', 'paper', 'pit-lane', 'pixel-grove'] as const;
export type BuiltinThemeId = typeof BUILTIN_THEME_IDS[number];

export const DEFAULT_THEME_ID: BuiltinThemeId = 'graphite';

const FONTS: LockerThemeFonts = { ui: 'Inter', code: 'JetBrains Mono', uiSize: 13, codeSize: 14, lineHeight: 1.5, ligatures: true };

/** The default: neutral greys, with the accent kept for focus, links and selection. */
const GRAPHITE: LockerTheme = {
    name: 'Graphite',
    base: 'dark',
    version: 1,
    ui: {
        accent: '#6ea0f7', background: '#191919', surface: '#141414', text: '#e8e8e8', muted: '#8f8f8f', border: '#2a2a2a',
        success: '#4cb782', warning: '#d6a243', error: '#ef6461', selection: '#6ea0f740', radius: 6, density: 'cozy'
    },
    chat: { userBubble: '#242424', aiBubble: '#191919', thinking: '#1e1e1e' },
    code: {
        keyword: '#e7a26f', string: '#a8c98a', comment: '#858585', function: '#86b4f5',
        type: '#d9c07c', number: '#7fcfc4', variable: '#e8e8e8'
    },
    fonts: { ...FONTS }
};

/** Near-black with a violet accent. */
const MIDNIGHT_LAB: LockerTheme = {
    name: 'Midnight Lab',
    base: 'dark',
    version: 1,
    ui: {
        accent: '#7856ff', background: '#0e0f14', surface: '#161823', text: '#e6e6f0', muted: '#8a8fa3', border: '#262a3a',
        success: '#3fb950', warning: '#d29922', error: '#f85149', selection: '#7856ff55', radius: 10, density: 'cozy'
    },
    chat: { userBubble: '#1f2240', aiBubble: '#161823', thinking: '#1a1d2e' },
    code: {
        keyword: '#c792ea', string: '#c3e88d', comment: '#7d84a8', function: '#82aaff',
        type: '#ffcb6b', number: '#f78c6c', variable: '#e6e6f0'
    },
    fonts: { ...FONTS }
};

/** Light: cream paper, ink text, ink-blue accent. */
const PAPER: LockerTheme = {
    name: 'Paper',
    base: 'light',
    version: 1,
    ui: {
        accent: '#1f4e9c', background: '#fbf7ee', surface: '#f3eddf', text: '#2b2a33', muted: '#6b6858', border: '#ddd5c0',
        success: '#1a7f37', warning: '#8a5a00', error: '#c62828', selection: '#1f4e9c33', radius: 8, density: 'cozy'
    },
    chat: { userBubble: '#e3e9f3', aiBubble: '#f3eddf', thinking: '#ede6d3' },
    code: {
        keyword: '#7a3e9d', string: '#2f6f37', comment: '#6e6a5a', function: '#1f4e9c',
        type: '#8a5a00', number: '#b5471f', variable: '#2b2a33'
    },
    fonts: { ...FONTS }
};

/** Dark navy, electric blue, safety-orange highlights. The theme of the FRC biome. */
const PIT_LANE: LockerTheme = {
    name: 'Pit Lane',
    base: 'dark',
    version: 1,
    ui: {
        accent: '#2f8fff', background: '#0a1424', surface: '#101d33', text: '#e4ecf7', muted: '#8296b3', border: '#1e3050',
        success: '#3ecf7a', warning: '#ff8a1f', error: '#ff5a5a', selection: '#2f8fff44', radius: 6, density: 'cozy'
    },
    chat: { userBubble: '#12305c', aiBubble: '#101d33', thinking: '#0e1a2e' },
    code: {
        keyword: '#ff9248', string: '#8fd694', comment: '#6f86a8', function: '#4da3ff',
        type: '#6fd3f7', number: '#ffc24d', variable: '#e4ecf7'
    },
    fonts: { ...FONTS }
};

/** Deep forest green, warm parchment text, leaf-green accent. The theme of the Godot biome. */
const PIXEL_GROVE: LockerTheme = {
    name: 'Pixel Grove',
    base: 'dark',
    version: 1,
    ui: {
        accent: '#6cc24a', background: '#0f1a14', surface: '#16251c', text: '#efe6cf', muted: '#9aa58c', border: '#263b2d',
        success: '#58c878', warning: '#e0b040', error: '#ef6b5b', selection: '#6cc24a40', radius: 4, density: 'cozy'
    },
    chat: { userBubble: '#1f3a26', aiBubble: '#16251c', thinking: '#13211a' },
    code: {
        keyword: '#f0a868', string: '#a8d672', comment: '#7d8f76', function: '#7fc8e8',
        type: '#e8cf7a', number: '#e88a8a', variable: '#efe6cf'
    },
    fonts: { ...FONTS }
};

function deepFreeze<T extends object>(value: T): Readonly<T> {
    for (const child of Object.values(value)) {
        if (typeof child === 'object' && child) {
            deepFreeze(child);
        }
    }
    return Object.freeze(value);
}

/**
 * The built-in themes, keyed by their stable id and listed in display order. Frozen: copy one with `cloneTheme`
 * before editing it. The same data ships as `themes/<id>.lockertheme.json` at the repo root.
 */
export const BUILTIN_THEMES: Readonly<Record<BuiltinThemeId, LockerTheme>> = deepFreeze({
    'graphite': GRAPHITE,
    'midnight-lab': MIDNIGHT_LAB,
    'paper': PAPER,
    'pit-lane': PIT_LANE,
    'pixel-grove': PIXEL_GROVE
});

export function isBuiltinThemeId(id: string): id is BuiltinThemeId {
    return (BUILTIN_THEME_IDS as readonly string[]).includes(id);
}
