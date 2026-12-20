// SPDX-License-Identifier: MIT

import { normalizeHex } from './color-utils.js';
import { resolveTheme } from './theme-defaults.js';
import {
    CHAT_COLOR_KEYS, CODE_COLOR_KEYS, LockerTheme, LockerThemeChat, LockerThemeCode, LockerThemeFonts, LockerThemeInput, LockerThemeUi,
    THEME_DENSITIES, THEME_FORMAT_VERSION, THEME_LIMITS, ThemeBase, ThemeDensity, UI_COLOR_KEYS
} from './theme-types.js';

export interface ParseThemeSuccess {
    ok: true;
    theme: LockerTheme;
    /** Things that were fixed or ignored, e.g. a number that was out of range. Safe to show to the user. */
    warnings: string[];
}

export interface ParseThemeFailure {
    ok: false;
    /** One message per problem, each starting with the field it is about. Safe to show to the user. */
    errors: string[];
}

export type ParseThemeResult = ParseThemeSuccess | ParseThemeFailure;

type JsonObject = Record<string, unknown>;

interface Issues {
    errors: string[];
    warnings: string[];
}

interface NumberRange {
    min: number;
    max: number;
}

// Font names end up inside a CSS declaration, so the allowed characters are deliberately few.
const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]*$/;
// C0 and C1 control characters plus the Unicode line and paragraph separators.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const TOP_LEVEL_KEYS = ['name', 'base', 'version', 'ui', 'chat', 'code', 'fonts'];
const MAX_UNKNOWN_KEYS_LISTED = 5;

function isJsonObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && !!value && !Array.isArray(value);
}

/** Never reads inherited properties, so a `__proto__` key in a file cannot stand in for a real field. */
function own(object: JsonObject, key: string): unknown {
    return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

/** A short, quoted rendering of a bad value for an error message. */
function show(value: unknown): string {
    let text: string;
    if (typeof value === 'string') {
        text = JSON.stringify(value);
    } else if (Array.isArray(value)) {
        text = 'a list';
    } else if (typeof value === 'object' && value) {
        text = 'an object';
    } else {
        text = String(value);
    }
    return text.length > 48 ? text.slice(0, 45) + '...' : text;
}

/** True for a font family name that is safe to put in CSS: letters, digits, spaces, `-` and `_`, at most 64 characters. */
export function isSafeFontName(value: unknown): value is string {
    return typeof value === 'string' && value.length <= THEME_LIMITS.fontNameMaxLength && FONT_NAME.test(value) && !value.endsWith(' ');
}

/** A key from the file, escaped and shortened so it can be shown in a message. */
function showKey(key: string): string {
    const escaped = JSON.stringify(key).slice(1, -1);
    return escaped.length > 32 ? escaped.slice(0, 29) + '...' : escaped;
}

function warnUnknownKeys(object: JsonObject, known: readonly string[], prefix: string, issues: Issues): void {
    const unknown = Object.keys(object).filter(key => !known.includes(key));
    for (const key of unknown.slice(0, MAX_UNKNOWN_KEYS_LISTED)) {
        issues.warnings.push(`${prefix}${showKey(key)}: unknown setting, ignored`);
    }
    if (unknown.length > MAX_UNKNOWN_KEYS_LISTED) {
        issues.warnings.push(`${prefix ? prefix.slice(0, -1) : 'theme'}: ${unknown.length - MAX_UNKNOWN_KEYS_LISTED} more unknown settings ignored`);
    }
}

function readName(value: unknown, issues: Issues): string | undefined {
    if (value === undefined) {
        issues.errors.push('name: missing. Give the theme a name, like "My Theme"');
        return undefined;
    }
    if (typeof value !== 'string') {
        issues.errors.push(`name: ${show(value)} is not text`);
        return undefined;
    }
    if (CONTROL_CHARACTERS.test(value)) {
        issues.errors.push('name: contains line breaks or control characters');
        return undefined;
    }
    const name = value.trim();
    if (name.length === 0 || name.length > THEME_LIMITS.nameMaxLength) {
        issues.errors.push(`name: must be 1 to ${THEME_LIMITS.nameMaxLength} characters long (this one is ${name.length})`);
        return undefined;
    }
    return name;
}

function readBase(value: unknown, issues: Issues): ThemeBase | undefined {
    if (value === 'dark' || value === 'light') {
        return value;
    }
    issues.errors.push(value === undefined ? 'base: missing. Use "dark" or "light"' : `base: ${show(value)} must be "dark" or "light"`);
    return undefined;
}

function checkVersion(value: unknown, issues: Issues): void {
    if (value !== undefined && value !== THEME_FORMAT_VERSION) {
        issues.errors.push(`version: ${show(value)} is not supported. This version of Locker reads version ${THEME_FORMAT_VERSION} themes`);
    }
}

function readColor(value: unknown, path: string, issues: Issues): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    const color = typeof value === 'string' ? normalizeHex(value) : undefined;
    if (!color) {
        issues.errors.push(`${path}: ${show(value)} is not a hex color like #7c5cff`);
    }
    return color;
}

function readNumber(value: unknown, range: NumberRange, path: string, issues: Issues): number | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        issues.errors.push(`${path}: ${show(value)} is not a number. Use a number from ${range.min} to ${range.max}`);
        return undefined;
    }
    const clamped = Math.max(range.min, Math.min(range.max, value));
    if (clamped !== value) {
        issues.warnings.push(`${path}: ${value} is outside ${range.min} to ${range.max}, using ${clamped}`);
    }
    return clamped;
}

function readFont(value: unknown, path: string, issues: Issues): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    const name = typeof value === 'string' ? value.trim() : value;
    if (!isSafeFontName(name)) {
        issues.errors.push(`${path}: ${show(value)} is not a font name. Use only letters, numbers, spaces, - and _ `
            + `(up to ${THEME_LIMITS.fontNameMaxLength} characters)`);
        return undefined;
    }
    return name;
}

function readDensity(value: unknown, issues: Issues): ThemeDensity | undefined {
    if (value === undefined) {
        return undefined;
    }
    const density = THEME_DENSITIES.find(candidate => candidate === value);
    if (!density) {
        issues.errors.push(`ui.density: ${show(value)} must be one of ${THEME_DENSITIES.join(', ')}`);
    }
    return density;
}

function readBoolean(value: unknown, path: string, issues: Issues): boolean | undefined {
    if (value === undefined || typeof value === 'boolean') {
        return value;
    }
    issues.errors.push(`${path}: ${show(value)} must be true or false`);
    return undefined;
}

/** Returns the section if it is an object, `{}` if it is left out, and reports anything else. */
function readSection(input: JsonObject, section: string, known: readonly string[], issues: Issues): JsonObject {
    const value = own(input, section);
    if (value === undefined) {
        return {};
    }
    if (!isJsonObject(value)) {
        issues.errors.push(`${section}: ${show(value)} must be an object, like { ... }`);
        return {};
    }
    warnUnknownKeys(value, known, section + '.', issues);
    return value;
}

/** Copies the known color keys of a section, leaving out the ones the file does not set. */
function readColors<K extends string>(source: JsonObject, keys: readonly K[], section: string, issues: Issues): Partial<Record<K, string>> {
    const result: Partial<Record<K, string>> = {};
    for (const key of keys) {
        const color = readColor(own(source, key), `${section}.${key}`, issues);
        if (color) {
            result[key] = color;
        }
    }
    return result;
}

/** Drops the keys whose value is `undefined`, so they never shadow a default. */
function defined<T extends object>(value: T): Partial<T> {
    const result: Partial<T> = {};
    for (const key of Object.keys(value) as (keyof T)[]) {
        if (value[key] !== undefined) {
            result[key] = value[key];
        }
    }
    return result;
}

/**
 * Validates anything that claims to be a theme and fills in what it leaves out. A theme is data only: colors must be
 * hex, font names plain words, numbers in range, and unknown keys are dropped, so nothing from a theme file can smuggle
 * CSS or script into the app.
 */
export function parseTheme(input: unknown): ParseThemeResult {
    if (!isJsonObject(input)) {
        return { ok: false, errors: [`Theme must be a JSON object like { "name": "My Theme", "base": "dark" }, not ${show(input)}`] };
    }
    const issues: Issues = { errors: [], warnings: [] };
    warnUnknownKeys(input, TOP_LEVEL_KEYS, '', issues);

    const name = readName(own(input, 'name'), issues);
    const base = readBase(own(input, 'base'), issues);
    checkVersion(own(input, 'version'), issues);

    const uiSource = readSection(input, 'ui', [...UI_COLOR_KEYS, 'radius', 'density'], issues);
    const ui: Partial<LockerThemeUi> = {
        ...readColors(uiSource, UI_COLOR_KEYS, 'ui', issues),
        ...defined({
            radius: readNumber(own(uiSource, 'radius'), THEME_LIMITS.radius, 'ui.radius', issues),
            density: readDensity(own(uiSource, 'density'), issues)
        })
    };
    const chat: Partial<LockerThemeChat> = readColors(readSection(input, 'chat', CHAT_COLOR_KEYS, issues), CHAT_COLOR_KEYS, 'chat', issues);
    const code: Partial<LockerThemeCode> = readColors(readSection(input, 'code', CODE_COLOR_KEYS, issues), CODE_COLOR_KEYS, 'code', issues);

    const fontSource = readSection(input, 'fonts', ['ui', 'code', 'uiSize', 'codeSize', 'lineHeight', 'ligatures'], issues);
    const fonts: Partial<LockerThemeFonts> = defined({
        ui: readFont(own(fontSource, 'ui'), 'fonts.ui', issues),
        code: readFont(own(fontSource, 'code'), 'fonts.code', issues),
        uiSize: readNumber(own(fontSource, 'uiSize'), THEME_LIMITS.fontSize, 'fonts.uiSize', issues),
        codeSize: readNumber(own(fontSource, 'codeSize'), THEME_LIMITS.fontSize, 'fonts.codeSize', issues),
        lineHeight: readNumber(own(fontSource, 'lineHeight'), THEME_LIMITS.lineHeight, 'fonts.lineHeight', issues),
        ligatures: readBoolean(own(fontSource, 'ligatures'), 'fonts.ligatures', issues)
    });

    if (issues.errors.length > 0 || !name || !base) {
        return { ok: false, errors: issues.errors };
    }
    const resolved: LockerThemeInput = { name, base, ui, chat, code, fonts };
    return { ok: true, theme: resolveTheme(resolved), warnings: issues.warnings };
}

/** Parses the text of a `.lockertheme.json` file. Never throws: bad JSON and oversized files come back as errors. */
export function parseThemeJson(text: string): ParseThemeResult {
    if (typeof text !== 'string') {
        return { ok: false, errors: ['Theme file is not text'] };
    }
    if (text.length > THEME_LIMITS.maxFileLength) {
        return { ok: false, errors: [`Theme file is too large (the limit is ${THEME_LIMITS.maxFileLength / 1024} KB)`] };
    }
    let data: unknown;
    try {
        // A leading byte order mark is common in files saved on Windows and is not valid JSON.
        data = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return { ok: false, errors: [`Theme file is not valid JSON: ${detail.slice(0, 200)}`] };
    }
    return parseTheme(data);
}
