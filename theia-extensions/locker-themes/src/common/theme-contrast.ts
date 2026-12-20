// SPDX-License-Identifier: MIT

import { blend, contrastRatio } from './color-utils.js';
import { CODE_COLOR_KEYS, LockerTheme } from './theme-types.js';

/** WCAG AA for body text. */
export const CONTRAST_TEXT = 4.5;
/** WCAG AA for large text and for UI parts such as icons, borders of controls and secondary labels. */
export const CONTRAST_UI = 3;

export interface ContrastCheck {
    /** Both fields, e.g. `ui.text on ui.background`. */
    pair: string;
    /** Path of the foreground field, e.g. `ui.text`. */
    foreground: string;
    /** Path of the background field, e.g. `ui.background`. */
    background: string;
    /** Rounded down to two decimals, so a failing pair never displays as passing. */
    ratio: number;
    required: number;
    ok: boolean;
}

/**
 * Measures every text/background pair the app actually draws. See-through colors are flattened first, onto the
 * layer they sit on, so the ratio is the one the user sees.
 */
export function checkContrast(theme: LockerTheme): ContrastCheck[] {
    const { ui, chat, code } = theme;
    const background = blend(ui.background, theme.base === 'light' ? '#ffffff' : '#000000');
    const layers: Record<string, string> = {
        'ui.background': background,
        'ui.surface': blend(ui.surface, background),
        'chat.userBubble': blend(chat.userBubble, background),
        'chat.aiBubble': blend(chat.aiBubble, background),
        'chat.thinking': blend(chat.thinking, background)
    };
    const inks: Record<string, string> = {
        'ui.text': ui.text, 'ui.muted': ui.muted, 'ui.accent': ui.accent,
        'ui.success': ui.success, 'ui.warning': ui.warning, 'ui.error': ui.error
    };
    for (const key of CODE_COLOR_KEYS) {
        inks[`code.${key}`] = code[key];
    }

    const check = (foreground: string, layer: string, required: number): ContrastCheck => {
        const ratio = contrastRatio(inks[foreground], layers[layer]);
        return { pair: `${foreground} on ${layer}`, foreground, background: layer, ratio: Math.floor(ratio * 100) / 100, required, ok: ratio >= required };
    };

    return [
        check('ui.text', 'ui.background', CONTRAST_TEXT),
        check('ui.text', 'ui.surface', CONTRAST_TEXT),
        check('ui.muted', 'ui.background', CONTRAST_UI),
        check('ui.muted', 'ui.surface', CONTRAST_UI),
        check('ui.accent', 'ui.background', CONTRAST_UI),
        check('ui.success', 'ui.background', CONTRAST_UI),
        check('ui.warning', 'ui.background', CONTRAST_UI),
        check('ui.error', 'ui.background', CONTRAST_UI),
        ...CODE_COLOR_KEYS.map(key => check(`code.${key}`, 'ui.background', CONTRAST_TEXT)),
        check('ui.text', 'chat.userBubble', CONTRAST_TEXT),
        check('ui.text', 'chat.aiBubble', CONTRAST_TEXT),
        check('ui.text', 'chat.thinking', CONTRAST_TEXT),
        check('ui.muted', 'chat.thinking', CONTRAST_UI)
    ];
}
