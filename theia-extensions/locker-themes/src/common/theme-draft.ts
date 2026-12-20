// SPDX-License-Identifier: MIT

import { normalizeHex } from './color-utils.js';
import { ContrastCheck } from './theme-contrast.js';
import { cloneTheme, exportTheme } from './theme-io.js';
import { CHAT_COLOR_KEYS, CODE_COLOR_KEYS, LockerTheme, THEME_DENSITIES, THEME_LIMITS, UI_COLOR_KEYS } from './theme-types.js';
import { isSafeFontName, parseTheme } from './theme-validate.js';

export type UiColorKey = typeof UI_COLOR_KEYS[number];
export type ChatColorKey = typeof CHAT_COLOR_KEYS[number];
export type CodeColorKey = typeof CODE_COLOR_KEYS[number];

/** A color of a theme, addressed the way theme files and error messages do: `ui.accent`, `chat.userBubble`, `code.keyword`. */
export type ThemeColorField = `ui.${UiColorKey}` | `chat.${ChatColorKey}` | `code.${CodeColorKey}`;
export type ThemeNumberField = 'ui.radius' | 'fonts.uiSize' | 'fonts.codeSize' | 'fonts.lineHeight';
export type ThemeFontField = 'fonts.ui' | 'fonts.code';
/** Every field the theme editor can change. */
export type ThemeDraftField = 'name' | 'base' | 'ui.density' | 'fonts.ligatures' | ThemeColorField | ThemeNumberField | ThemeFontField;

export const UI_COLOR_FIELDS: readonly ThemeColorField[] = UI_COLOR_KEYS.map(key => `ui.${key}` as const);
export const CHAT_COLOR_FIELDS: readonly ThemeColorField[] = CHAT_COLOR_KEYS.map(key => `chat.${key}` as const);
export const CODE_COLOR_FIELDS: readonly ThemeColorField[] = CODE_COLOR_KEYS.map(key => `code.${key}` as const);

/** What the editor calls each field. Also used to name the two sides of a contrast pair. */
export const THEME_FIELD_LABELS: Readonly<Record<ThemeDraftField, string>> = {
    'name': 'Name',
    'base': 'Base',
    'ui.accent': 'Accent',
    'ui.background': 'Background',
    'ui.surface': 'Panels',
    'ui.text': 'Text',
    'ui.muted': 'Muted text',
    'ui.border': 'Borders',
    'ui.success': 'Success',
    'ui.warning': 'Warning',
    'ui.error': 'Error',
    'ui.selection': 'Selection',
    'ui.radius': 'Corner radius',
    'ui.density': 'Spacing',
    'chat.userBubble': 'Your messages',
    'chat.aiBubble': 'AI messages',
    'chat.thinking': 'Thinking',
    'code.keyword': 'Keywords',
    'code.string': 'Text in quotes',
    'code.comment': 'Comments',
    'code.function': 'Functions',
    'code.type': 'Types',
    'code.number': 'Numbers',
    'code.variable': 'Variables',
    'fonts.ui': 'Interface font',
    'fonts.code': 'Code font',
    'fonts.uiSize': 'Interface size',
    'fonts.codeSize': 'Code size',
    'fonts.lineHeight': 'Line height',
    'fonts.ligatures': 'Ligatures'
};

export function isThemeDraftField(value: string): value is ThemeDraftField {
    return Object.prototype.hasOwnProperty.call(THEME_FIELD_LABELS, value);
}

/** The label of a field path such as `ui.text`. Unknown paths are returned as they are. */
export function themeFieldLabel(path: string): string {
    return isThemeDraftField(path) ? THEME_FIELD_LABELS[path] : path;
}

/** A contrast pair in the editor's words, e.g. "Muted text on Panels". */
export function describeContrastPair(check: Pick<ContrastCheck, 'foreground' | 'background'>): string {
    return `${themeFieldLabel(check.foreground)} on ${themeFieldLabel(check.background)}`;
}

export interface FieldValue<T> {
    readonly ok: true;
    readonly value: T;
}

export interface FieldProblem {
    readonly ok: false;
    /** One short sentence without a full stop. Safe to show to the user. */
    readonly error: string;
}

export type FieldResult<T> = FieldValue<T> | FieldProblem;

export interface NumberRange {
    readonly min: number;
    readonly max: number;
}

const BARE_HEX = /^(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
/** Digits with at most one decimal sign. A comma counts as one too: it is what many keyboards type. */
const PLAIN_NUMBER = /^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/;

function problem(error: string): FieldProblem {
    return { ok: false, error };
}

/**
 * What a hex text field accepts: `#rgb`, `#rrggbb` or `#rrggbbaa`, in any case, with or without the `#` and with
 * spaces around it. The value is the canonical spelling: lowercase `#rrggbb`, or `#rrggbbaa` when see-through.
 */
export function parseHexField(text: string): FieldResult<string> {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
        return problem('Enter a color like #7c5cff');
    }
    const value = normalizeHex(BARE_HEX.test(trimmed) ? '#' + trimmed : trimmed);
    return value ? { ok: true, value } : problem('Not a hex color. Use #rgb, #rrggbb or #rrggbbaa');
}

/** The opaque `#rrggbb` part of a color, which is all `<input type="color">` understands. */
export function colorPickerValue(hex: string): string {
    const value = normalizeHex(hex);
    return value ? value.slice(0, 7) : '#000000';
}

/**
 * The color to store after the user picked `picked` in `<input type="color">`. The picker only knows opaque
 * colors, so the see-through part of the color it replaces is kept: picking a new selection color must not
 * turn the selection solid.
 */
export function applyPickedColor(current: string, picked: string): string {
    const next = normalizeHex(picked);
    if (!next) {
        return current;
    }
    const previous = normalizeHex(current);
    return next.slice(0, 7) + (previous && previous.length === 9 ? previous.slice(7) : '');
}

/** A plain decimal number inside `range`. No exponents, no units. `1,5` is read as `1.5`. */
export function parseNumberField(text: string, range: NumberRange): FieldResult<number> {
    const trimmed = text.trim();
    const value = PLAIN_NUMBER.test(trimmed) ? Number(trimmed.replace(',', '.')) : NaN;
    if (!Number.isFinite(value)) {
        return problem(`Enter a number from ${range.min} to ${range.max}`);
    }
    if (value < range.min || value > range.max) {
        return problem(`Must be from ${range.min} to ${range.max}`);
    }
    return { ok: true, value };
}

/**
 * The value one step above (`direction` 1) or below (-1) `current`: what the arrow keys do in a number field. The
 * result is a whole number of steps, stays inside `range` and has no floating point noise (1.5 + 0.05 gives 1.55,
 * not 1.5500000000000003).
 */
export function stepNumberField(current: number, step: number, direction: 1 | -1, range: NumberRange): number {
    if (!Number.isFinite(current) || !(step > 0)) {
        return current;
    }
    const stepped = Math.round(current / step + direction) * step;
    return Number(Math.min(range.max, Math.max(range.min, stepped)).toFixed(6));
}

/** A font family name the engine accepts: letters, digits, spaces, `-` and `_`. */
export function parseFontField(text: string): FieldResult<string> {
    const name = text.trim();
    if (name.length === 0) {
        return problem('Enter the name of a font, like Inter');
    }
    if (!isSafeFontName(name)) {
        return problem(`Use only letters, numbers, spaces, - and _ (up to ${THEME_LIMITS.fontNameMaxLength} characters)`);
    }
    return { ok: true, value: name };
}

function hasControlCharacters(text: string): boolean {
    for (let index = 0; index < text.length; index++) {
        const code = text.charCodeAt(index);
        if (code < 0x20 || (code >= 0x7f && code <= 0x9f) || code === 0x2028 || code === 0x2029) {
            return true;
        }
    }
    return false;
}

/** A theme name: 1 to 64 characters once trimmed, on one line. */
export function parseNameField(text: string): FieldResult<string> {
    if (hasControlCharacters(text)) {
        return problem('The name cannot contain line breaks or control characters');
    }
    const name = text.trim();
    if (name.length === 0) {
        return problem('Give the theme a name');
    }
    if (name.length > THEME_LIMITS.nameMaxLength) {
        return problem(`Keep the name to ${THEME_LIMITS.nameMaxLength} characters or fewer (this one has ${name.length})`);
    }
    return { ok: true, value: name };
}

export function numberFieldRange(field: ThemeNumberField): NumberRange {
    switch (field) {
        case 'ui.radius': return THEME_LIMITS.radius;
        case 'fonts.lineHeight': return THEME_LIMITS.lineHeight;
        default: return THEME_LIMITS.fontSize;
    }
}

type FieldKind = 'name' | 'base' | 'density' | 'toggle' | 'color' | 'number' | 'font';
type ThemeSection = 'ui' | 'chat' | 'code' | 'fonts';
type FieldData = string | number | boolean;

function isNumberField(field: ThemeDraftField): field is ThemeNumberField {
    return field === 'ui.radius' || field === 'fonts.uiSize' || field === 'fonts.codeSize' || field === 'fonts.lineHeight';
}

function fieldKind(field: ThemeDraftField): FieldKind {
    if (field === 'name' || field === 'base') {
        return field;
    }
    if (field === 'ui.density') {
        return 'density';
    }
    if (field === 'fonts.ligatures') {
        return 'toggle';
    }
    if (isNumberField(field)) {
        return 'number';
    }
    return field === 'fonts.ui' || field === 'fonts.code' ? 'font' : 'color';
}

function splitField(field: ThemeDraftField): [ThemeSection, string] {
    const dot = field.indexOf('.');
    return [field.slice(0, dot) as ThemeSection, field.slice(dot + 1)];
}

/** The current value of a field of a theme. */
export function themeFieldValue(theme: LockerTheme, field: ThemeDraftField): FieldData {
    if (field === 'name' || field === 'base') {
        return theme[field];
    }
    const [section, key] = splitField(field);
    return (theme[section] as unknown as Record<string, FieldData>)[key];
}

/** A copy of `theme` with one field replaced. The value is not checked here. */
function withFieldValue(theme: LockerTheme, field: ThemeDraftField, value: FieldData): LockerTheme {
    const next = cloneTheme(theme);
    if (field === 'name' || field === 'base') {
        (next as unknown as Record<string, FieldData>)[field] = value;
    } else {
        const [section, key] = splitField(field);
        (next[section] as unknown as Record<string, FieldData>)[key] = value;
    }
    return next;
}

function parseFieldInput(field: ThemeDraftField, input: string | boolean): FieldResult<FieldData> {
    const kind = fieldKind(field);
    if (kind === 'toggle') {
        return typeof input === 'boolean' ? { ok: true, value: input } : problem('Must be on or off');
    }
    if (typeof input !== 'string') {
        return problem('Not a valid value');
    }
    switch (kind) {
        case 'name': return parseNameField(input);
        case 'base': return input === 'dark' || input === 'light' ? { ok: true, value: input } : problem('Must be dark or light');
        case 'density': return THEME_DENSITIES.some(density => density === input) ? { ok: true, value: input } : problem(`Must be one of ${THEME_DENSITIES.join(', ')}`);
        case 'number': return parseNumberField(input, numberFieldRange(field as ThemeNumberField));
        case 'font': return parseFontField(input);
        default: return parseHexField(input);
    }
}

type FieldTexts = Partial<Record<ThemeDraftField, string>>;

/**
 * A theme being edited. `theme` always holds the last valid value of every field, so it is a complete, valid theme
 * at any moment and can be previewed while the user is still typing. What the user typed is kept next to it, so a
 * half-typed or wrong value stays in its text field, with a message, instead of being thrown away.
 */
export interface ThemeDraft {
    readonly theme: LockerTheme;
    /** The text of the fields the user typed in, as typed. Fields that are not listed show the value from `theme`. */
    readonly text: Readonly<FieldTexts>;
    /** One message for each field whose text is not a valid value. */
    readonly errors: Readonly<FieldTexts>;
}

export function createDraft(theme: LockerTheme): ThemeDraft {
    return { theme: cloneTheme(theme), text: {}, errors: {} };
}

function without(texts: Readonly<FieldTexts>, field: ThemeDraftField): FieldTexts {
    const next: FieldTexts = { ...texts };
    delete next[field];
    return next;
}

function rejected(draft: ThemeDraft, field: ThemeDraftField, input: string | boolean, error: string): ThemeDraft {
    return { theme: draft.theme, text: { ...draft.text, [field]: String(input) }, errors: { ...draft.errors, [field]: error } };
}

/**
 * The draft after the user set `field` to `input`: the text of a text field, the value of a select, the picked color
 * of a color picker, or the state of a checkbox. A valid value goes into `theme`; anything else is kept as text with
 * an error and leaves `theme` as it was. Never throws.
 */
export function setDraftField(draft: ThemeDraft, field: ThemeDraftField, input: string | boolean): ThemeDraft {
    const parsed = parseFieldInput(field, input);
    if (!parsed.ok) {
        return rejected(draft, field, input, parsed.error);
    }
    // The engine has the last word, so `theme` can never hold something `parseTheme` would refuse.
    const checked = parseTheme(withFieldValue(draft.theme, field, parsed.value));
    if (!checked.ok) {
        return rejected(draft, field, input, checked.errors[0] ?? 'Not a valid value');
    }
    const kind = fieldKind(field);
    const typed = typeof input === 'string' && (kind === 'name' || kind === 'color' || kind === 'number' || kind === 'font');
    const canonical = String(themeFieldValue(checked.theme, field));
    return {
        theme: checked.theme,
        text: typed && input !== canonical ? { ...draft.text, [field]: input } : without(draft.text, field),
        errors: without(draft.errors, field)
    };
}

/**
 * Call when a text field loses focus: valid text is replaced by its canonical spelling (`#ABC` becomes `#aabbcc`,
 * spaces around a name go away). Text with an error stays, so the user can see and fix it.
 */
export function settleDraftField(draft: ThemeDraft, field: ThemeDraftField): ThemeDraft {
    if (draft.errors[field] !== undefined || draft.text[field] === undefined) {
        return draft;
    }
    return { theme: draft.theme, text: without(draft.text, field), errors: draft.errors };
}

/** What the input of `field` should show. */
export function draftFieldText(draft: ThemeDraft, field: ThemeDraftField): string {
    return draft.text[field] ?? String(themeFieldValue(draft.theme, field));
}

export function hasDraftErrors(draft: ThemeDraft): boolean {
    return Object.keys(draft.errors).length > 0;
}

/** True when two themes would be written to the same file contents. */
export function sameTheme(a: LockerTheme, b: LockerTheme): boolean {
    return exportTheme(a) === exportTheme(b);
}

/** True when the draft differs from `baseline`, or holds text that still has to be fixed or thrown away. */
export function isDraftChanged(draft: ThemeDraft, baseline: LockerTheme): boolean {
    return hasDraftErrors(draft) || !sameTheme(draft.theme, baseline);
}
