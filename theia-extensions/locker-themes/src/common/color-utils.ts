// SPDX-License-Identifier: MIT

/** Channels are 0-255, alpha is 0-1. */
export interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
}

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/** True for `#rgb`, `#rrggbb` and `#rrggbbaa`. Nothing else counts as a color in a theme. */
export function isHexColor(value: unknown): value is string {
    return typeof value === 'string' && HEX_COLOR.test(value);
}

export function parseHex(hex: string): Rgba | undefined {
    if (!isHexColor(hex)) {
        return undefined;
    }
    const digits = hex.length === 4 ? hex.slice(1).replace(/./g, digit => digit + digit) : hex.slice(1);
    return {
        r: parseInt(digits.slice(0, 2), 16),
        g: parseInt(digits.slice(2, 4), 16),
        b: parseInt(digits.slice(4, 6), 16),
        a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1
    };
}

function channelToHex(value: number): string {
    return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

/** Lowercase `#rrggbb`, or `#rrggbbaa` when the color is not fully opaque. */
export function formatHex(color: Rgba): string {
    const alpha = channelToHex(color.a * 255);
    return '#' + channelToHex(color.r) + channelToHex(color.g) + channelToHex(color.b) + (alpha === 'ff' ? '' : alpha);
}

/** Like `parseHex`, but throws: for callers that already hold a validated theme. */
export function toRgba(hex: string): Rgba {
    const color = parseHex(hex);
    if (!color) {
        throw new TypeError(`Not a hex color: ${String(hex).slice(0, 32)}`);
    }
    return color;
}

/** The canonical spelling of a color (`#ABC` becomes `#aabbcc`), or `undefined` if it is not a hex color. */
export function normalizeHex(hex: string): string | undefined {
    const color = parseHex(hex);
    return color && formatHex(color);
}

/** Replaces the alpha of a color. `alpha` is 0-1. */
export function withAlpha(hex: string, alpha: number): string {
    return formatHex({ ...toRgba(hex), a: Math.max(0, Math.min(1, alpha)) });
}

/** Alpha-composites `foreground` over `background`. The result is opaque when the background is. */
export function blend(foreground: string, background: string): string {
    const top = toRgba(foreground);
    const bottom = toRgba(background);
    const alpha = top.a + bottom.a * (1 - top.a);
    if (alpha === 0) {
        return formatHex({ r: 0, g: 0, b: 0, a: 0 });
    }
    const channel = (t: number, b: number): number => (t * top.a + b * bottom.a * (1 - top.a)) / alpha;
    return formatHex({ r: channel(top.r, bottom.r), g: channel(top.g, bottom.g), b: channel(top.b, bottom.b), a: alpha });
}

/** Linear mix in sRGB: `amount` 0 returns `from`, 1 returns `to`. */
export function mix(from: string, to: string, amount: number): string {
    const a = toRgba(from);
    const b = toRgba(to);
    const t = Math.max(0, Math.min(1, amount));
    const lerp = (x: number, y: number): number => x + (y - x) * t;
    return formatHex({ r: lerp(a.r, b.r), g: lerp(a.g, b.g), b: lerp(a.b, b.b), a: lerp(a.a, b.a) });
}

/** Mixes toward white, keeping alpha. */
export function lighten(hex: string, amount: number): string {
    return mix(hex, withAlpha('#ffffff', toRgba(hex).a), amount);
}

/** Mixes toward black, keeping alpha. */
export function darken(hex: string, amount: number): string {
    return mix(hex, withAlpha('#000000', toRgba(hex).a), amount);
}

/** WCAG 2.x relative luminance, 0 (black) to 1 (white). Alpha is ignored. */
export function relativeLuminance(hex: string): number {
    const { r, g, b } = toRgba(hex);
    const linear = (channel: number): number => {
        const value = channel / 255;
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * WCAG contrast ratio, 1 to 21. A see-through `foreground` is composited over `background` first.
 * The background's own alpha is ignored, so flatten it with `blend` if it sits on something else.
 */
export function contrastRatio(foreground: string, background: string): number {
    const opaqueBackground = withAlpha(background, 1);
    const a = relativeLuminance(blend(foreground, opaqueBackground));
    const b = relativeLuminance(opaqueBackground);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/**
 * Text color for labels drawn on `background`: the first of `preferred` that reaches AA (4.5:1), otherwise whichever
 * of white and black contrasts more. One of those two always reaches at least 4.58:1.
 */
export function readableOn(background: string, preferred: readonly string[] = ['#ffffff']): string {
    const readable = preferred.find(candidate => contrastRatio(candidate, background) >= 4.5);
    if (readable) {
        return blend(readable, withAlpha(background, 1));
    }
    return contrastRatio('#ffffff', background) >= contrastRatio('#000000', background) ? '#ffffff' : '#000000';
}

/**
 * Returns `foreground` (flattened over `background`) if it already reaches `minRatio`, otherwise the closest step
 * toward white or black that does. Used for derived colors, so that a fallback is never unreadable.
 */
export function ensureContrast(foreground: string, background: string, minRatio: number): string {
    const opaqueBackground = withAlpha(background, 1);
    const start = blend(foreground, opaqueBackground);
    if (contrastRatio(start, opaqueBackground) >= minRatio) {
        return start;
    }
    const target = contrastRatio('#ffffff', opaqueBackground) >= contrastRatio('#000000', opaqueBackground) ? '#ffffff' : '#000000';
    const steps = 20;
    for (let step = 1; step < steps; step++) {
        const candidate = mix(start, target, step / steps);
        if (contrastRatio(candidate, opaqueBackground) >= minRatio) {
            return candidate;
        }
    }
    return target;
}
