// SPDX-License-Identifier: MIT

import {
    BIOME_LIMITS, BiomeAction, BiomeActionKind, BiomeAgent, BiomeGodotAction, BiomeManifest, BiomeShellAction, DEFAULT_AGENT_PROMPT_FILE,
    DEFAULT_BIOME_ICON, ProjectBiomeOverride
} from './biome-manifest.js';

export interface ParseSuccess<T> {
    ok: true;
    value: T;
    /** Things that were ignored or tidied up, e.g. a field this version of Locker does not know. Safe to show to the user. */
    warnings: string[];
}

export interface ParseFailure {
    ok: false;
    /** One message per problem, each starting with the field it is about. Safe to show to the user. */
    errors: string[];
}

export type ParseResult<T> = ParseSuccess<T> | ParseFailure;

type JsonObject = Record<string, unknown>;

interface Issues {
    errors: string[];
    warnings: string[];
}

/** For text that is shown to the user or handed to a shell. */
interface TextRule {
    /** Longest allowed length in characters, counted after the ends are trimmed. */
    max: number;
    /** True when the field has to be there. */
    required?: boolean;
    /** True when `""` is a fine value. */
    allowEmpty?: boolean;
    /** What to do about a missing or empty value, e.g. `Give the biome a name, like "Godot"`. */
    hint?: string;
}

/** For a value with a fixed shape, like an id or a file name. */
interface WordRule {
    pattern: RegExp;
    /** Longest allowed length. Checked before `pattern`, so a huge value costs nothing. */
    max: number;
    /** Ends the message after the bad value, e.g. `is not a tool name. Use ...`. */
    problem: string;
}

const ID_RULE: WordRule = {
    pattern: /^[a-z][a-z0-9-]*$/,
    max: BIOME_LIMITS.idMaxLength,
    problem: `must start with a lowercase letter and use only lowercase letters, digits and dashes (up to ${BIOME_LIMITS.idMaxLength} characters)`
};
// The icon name becomes a CSS class, so the allowed characters are deliberately few.
const ICON_RULE: WordRule = {
    pattern: /^codicon-[a-z0-9-]+$/,
    max: BIOME_LIMITS.iconMaxLength,
    problem: 'is not an icon name. Use a codicon like "codicon-rocket" (lowercase letters, digits and dashes)'
};
const THEME_ID_RULE: WordRule = {
    pattern: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    max: BIOME_LIMITS.themeIdMaxLength,
    problem: 'is not a theme id. Use lowercase letters, digits and single dashes, like "pit-lane"'
};
const EXTENSION_ID_RULE: WordRule = {
    pattern: /^[a-z0-9][a-z0-9-]*\.[a-z0-9][a-z0-9-]*$/i,
    max: BIOME_LIMITS.extensionIdMaxLength,
    problem: 'is not an extension id. Use the Open VSX form publisher.name, like "redhat.java" (letters, digits and dashes)'
};
// No slashes, no leading dot: the prompt can only ever be a file directly inside the biome's own folder.
const PROMPT_FILE_RULE: WordRule = {
    pattern: /^[a-z0-9][a-z0-9._-]*\.md$/i,
    max: BIOME_LIMITS.promptFileNameMaxLength,
    problem: 'must be the name of a .md file in the biome folder, like "agent.md" (letters, digits, dots, dashes and underscores, no folders)'
};
const TOOL_NAME_RULE: WordRule = {
    pattern: /^[a-z][a-z0-9_]*$/,
    max: BIOME_LIMITS.toolNameMaxLength,
    problem: 'is not a tool name. Use lowercase letters, digits and underscores, starting with a letter, like "frc_project_info" '
        + `(up to ${BIOME_LIMITS.toolNameMaxLength} characters)`
};

const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const DETECT_CHARACTERS = /^[A-Za-z0-9._\-*?/]+$/;
// C0 and C1 control characters (line breaks and tabs among them), the Unicode line and paragraph separators, and the
// characters that override the reading direction, which can make a command or a question look like a different one.
const UNSAFE_IN_TEXT = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/;
// The same, except that line breaks and tabs are fine in a prompt.
const UNSAFE_IN_PROMPT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
// Everything invisible: the above plus zero-width characters and the byte order mark.
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

const MANIFEST_KEYS = ['id', 'name', 'tagline', 'icon', 'color', 'defaultTheme', 'detect', 'extensions', 'agent', 'actions'];
const AGENT_KEYS = ['prompt', 'tools', 'starterPrompts'];
const ACTION_KEYS = ['id', 'label', 'icon', 'confirm', 'command', 'windowsCommand', 'useWpilibJdk', 'godot', 'kind'];
const SHELL_ONLY_KEYS = ['windowsCommand', 'useWpilibJdk'];
const OVERRIDE_KEYS = ['biome', 'promptAppend'];

const ACTION_EXAMPLE = '{ "id": "build", "label": "Build", "command": "make" }';
const MAX_UNKNOWN_KEYS_LISTED = 10;
const MAX_SHOWN_LENGTH = 40;
const MAX_SHOWN_KEY_LENGTH = 32;

function isJsonObject(value: unknown): value is JsonObject {
    return typeof value === 'object' && !!value && !Array.isArray(value);
}

/** Never reads inherited properties, so a `__proto__` key in a file cannot stand in for a real field. */
function own(object: JsonObject, key: string): unknown {
    return Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

/** Makes text that came from a file safe to put in a message: nothing invisible, nothing that reorders what is around it. */
function printable(text: string): string {
    return text.replace(UNPRINTABLE, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
}

/** A short, quoted rendering of a value from a file, safe to put in a message. */
export function showValue(value: unknown): string {
    if (typeof value === 'string') {
        const cut = value.length > MAX_SHOWN_LENGTH;
        return printable(JSON.stringify(cut ? value.slice(0, MAX_SHOWN_LENGTH) : value)) + (cut ? '...' : '');
    }
    if (Array.isArray(value)) {
        return 'a list';
    }
    if (typeof value === 'object' && value) {
        return 'an object';
    }
    return printable(String(value).slice(0, MAX_SHOWN_LENGTH));
}

/** A key from the file, escaped and shortened so it can be shown in a message. */
function showKey(key: string): string {
    const cut = key.length > MAX_SHOWN_KEY_LENGTH;
    return printable(JSON.stringify(cut ? key.slice(0, MAX_SHOWN_KEY_LENGTH) : key).slice(1, -1)) + (cut ? '...' : '');
}

/** Length as a person counts it: a character outside the basic plane, like most emoji, is one and not two. */
function countCharacters(text: string): number {
    let count = 0;
    for (let index = 0; index < text.length; index += (text.codePointAt(index) ?? 0) > 0xffff ? 2 : 1) {
        count++;
    }
    return count;
}

/** Drops the keys whose value is `undefined`, so a field the file leaves out is left out of the result too. */
function defined<T extends object>(value: T): T {
    const result: Partial<T> = {};
    for (const key of Object.keys(value) as (keyof T)[]) {
        if (value[key] !== undefined) {
            result[key] = value[key];
        }
    }
    return result as T;
}

function warnUnknownKeys(object: JsonObject, known: readonly string[], prefix: string, issues: Issues): void {
    const unknown = Object.keys(object).filter(key => !known.includes(key));
    for (const key of unknown.slice(0, MAX_UNKNOWN_KEYS_LISTED)) {
        issues.warnings.push(`${prefix}${showKey(key)}: unknown field, ignored`);
    }
    if (unknown.length > MAX_UNKNOWN_KEYS_LISTED) {
        issues.warnings.push(`${prefix ? prefix.slice(0, -1) : 'file'}: ${unknown.length - MAX_UNKNOWN_KEYS_LISTED} more unknown fields ignored`);
    }
}

/**
 * Reads text that is shown to the user or handed to a shell: one line, no control characters, ends trimmed, and
 * `rule.max` characters at most. Returns `undefined` when the field is left out or wrong; wrong is also reported.
 */
function readText(value: unknown, path: string, rule: TextRule, issues: Issues): string | undefined {
    if (value === undefined) {
        if (rule.required) {
            issues.errors.push(`${path}: missing${rule.hint ? `. ${rule.hint}` : ''}`);
        }
        return undefined;
    }
    if (typeof value !== 'string') {
        issues.errors.push(`${path}: ${showValue(value)} is not text`);
        return undefined;
    }
    if (UNSAFE_IN_TEXT.test(value)) {
        issues.errors.push(`${path}: must be a single line with no control characters`);
        return undefined;
    }
    const text = value.trim();
    const length = countCharacters(text);
    if (length === 0 && !rule.allowEmpty) {
        issues.errors.push(`${path}: is empty. ${rule.hint ?? 'Write some text or remove it'}`);
        return undefined;
    }
    if (length > rule.max) {
        issues.errors.push(`${path}: is ${length} characters long, the limit is ${rule.max}`);
        return undefined;
    }
    return text;
}

/** Reads a value with a fixed shape. `missing` makes the field required and says what to tell the author when it is not there. */
function readWord(value: unknown, path: string, rule: WordRule, issues: Issues, missing?: string): string | undefined {
    if (value === undefined && missing) {
        issues.errors.push(`${path}: missing. ${missing}`);
        return undefined;
    }
    if (typeof value !== 'string' || value.length > rule.max || !rule.pattern.test(value)) {
        issues.errors.push(`${path}: ${showValue(value)} ${rule.problem}`);
        return undefined;
    }
    return value;
}

function readOptionalWord(value: unknown, path: string, rule: WordRule, issues: Issues): string | undefined {
    return value === undefined ? undefined : readWord(value, path, rule, issues);
}

function readColor(value: unknown, path: string, issues: Issues): string | undefined {
    if (value === undefined) {
        issues.errors.push(`${path}: missing. Use a hex color like #7c5cff`);
        return undefined;
    }
    if (typeof value !== 'string' || !HEX_COLOR.test(value)) {
        issues.errors.push(`${path}: ${showValue(value)} is not a hex color like #7c5cff`);
        return undefined;
    }
    const digits = value.length === 4 ? value.slice(1).replace(/./g, digit => digit + digit) : value.slice(1);
    return '#' + digits.toLowerCase();
}

function readBoolean(value: unknown, path: string, issues: Issues): boolean | undefined {
    if (value === undefined || typeof value === 'boolean') {
        return value;
    }
    issues.errors.push(`${path}: ${showValue(value)} must be true or false`);
    return undefined;
}

/** Says what is wrong with a `detect` pattern, or returns `undefined` when it is fine. */
function detectPatternProblem(pattern: string): string | undefined {
    if (pattern.length > BIOME_LIMITS.detectPatternMaxLength) {
        return `is ${pattern.length} characters long, the limit is ${BIOME_LIMITS.detectPatternMaxLength}`;
    }
    if (pattern.includes('\\')) {
        return 'uses a backslash. Write / between folder names';
    }
    if (!DETECT_CHARACTERS.test(pattern)) {
        return 'may only use letters, digits and . _ - * ? /';
    }
    if (pattern.startsWith('/')) {
        return 'must be relative to the project folder, so it cannot start with /';
    }
    const segments = pattern.split('/');
    if (segments.includes('..') || segments.includes('.')) {
        return 'must stay inside the project folder, so it cannot use . or .. as a folder name';
    }
    if (segments.includes('')) {
        return 'has an empty folder name: remove the doubled or trailing /';
    }
    return undefined;
}

function readDetectPattern(value: unknown, path: string, issues: Issues): string | undefined {
    if (typeof value !== 'string') {
        issues.errors.push(`${path}: ${showValue(value)} is not text`);
        return undefined;
    }
    if (value === '') {
        issues.errors.push(`${path}: is empty. Write a file name or a pattern, like "project.godot"`);
        return undefined;
    }
    const problem = detectPatternProblem(value);
    if (problem) {
        issues.errors.push(`${path}: ${showValue(value)} ${problem}`);
        return undefined;
    }
    return value;
}

/** Returns the entries to check: none when the list is left out, and only the first `max` when it is too long. */
function readList(value: unknown, path: string, max: number, example: string, issues: Issues): unknown[] {
    if (value === undefined) {
        return [];
    }
    if (!Array.isArray(value)) {
        issues.errors.push(`${path}: ${showValue(value)} must be a list, like ${example}`);
        return [];
    }
    if (value.length > max) {
        issues.errors.push(`${path}: has ${value.length} entries, the limit is ${max}`);
    }
    return value.slice(0, max);
}

/** Reads a list of text values with `readEntry`. An entry that is already in the list is dropped with a warning. */
function readStrings(
    value: unknown, path: string, max: number, example: string, issues: Issues, readEntry: (entry: unknown, entryPath: string) => string | undefined
): string[] {
    const result: string[] = [];
    readList(value, path, max, example, issues).forEach((entry, index) => {
        const entryPath = `${path}[${index}]`;
        const text = readEntry(entry, entryPath);
        if (text === undefined) {
            return;
        }
        if (result.includes(text)) {
            issues.warnings.push(`${entryPath}: ${showValue(text)} is listed twice, ignored`);
        } else {
            result.push(text);
        }
    });
    return result;
}

/** Returns the section if it is an object, `{}` if it is left out, and reports anything else. */
function readSection(value: unknown, path: string, known: readonly string[], example: string, issues: Issues): JsonObject {
    if (value === undefined) {
        return {};
    }
    if (!isJsonObject(value)) {
        issues.errors.push(`${path}: ${showValue(value)} must be an object, like ${example}`);
        return {};
    }
    warnUnknownKeys(value, known, `${path}.`, issues);
    return value;
}

function readAgent(value: unknown, issues: Issues): BiomeAgent {
    const source = readSection(value, 'agent', AGENT_KEYS, '{ "prompt": "agent.md" }', issues);
    return {
        prompt: readOptionalWord(own(source, 'prompt'), 'agent.prompt', PROMPT_FILE_RULE, issues) ?? DEFAULT_AGENT_PROMPT_FILE,
        tools: readStrings(own(source, 'tools'), 'agent.tools', BIOME_LIMITS.maxTools, '["frc_project_info"]', issues,
            (entry, entryPath) => readWord(entry, entryPath, TOOL_NAME_RULE, issues)),
        starterPrompts: readStrings(own(source, 'starterPrompts'), 'agent.starterPrompts', BIOME_LIMITS.maxStarterPrompts, '["Explain this project"]', issues,
            (entry, entryPath) => readText(entry, entryPath, { max: BIOME_LIMITS.starterPromptMaxLength, required: true }, issues))
    };
}

function readGodotMode(value: unknown, path: string, issues: Issues): BiomeGodotAction['godot'] | undefined {
    if (value === undefined || value === 'run' || value === 'editor') {
        return value;
    }
    issues.errors.push(`${path}: ${showValue(value)} must be "run" or "editor"`);
    return undefined;
}

/**
 * Reads one action. `usedIds` maps each id seen so far to where it was first used. Returns `undefined` when the action
 * is wrong, which is also reported.
 */
function readAction(value: unknown, path: string, usedIds: Map<string, string>, issues: Issues): BiomeAction | undefined {
    if (!isJsonObject(value)) {
        issues.errors.push(`${path}: ${showValue(value)} must be an object, like ${ACTION_EXAMPLE}`);
        return undefined;
    }
    warnUnknownKeys(value, ACTION_KEYS, `${path}.`, issues);

    const id = readWord(own(value, 'id'), `${path}.id`, ID_RULE, issues, 'Give the action a short lowercase id, like "build"');
    if (id !== undefined) {
        const firstUse = usedIds.get(id);
        if (firstUse) {
            issues.errors.push(`${path}.id: ${showValue(id)} is already used by ${firstUse}. Every action needs its own id`);
        } else {
            usedIds.set(id, path);
        }
    }
    const label = readText(own(value, 'label'), `${path}.label`,
        { max: BIOME_LIMITS.actionLabelMaxLength, required: true, hint: 'This is the text on the button, like "Build"' }, issues);
    const icon = readOptionalWord(own(value, 'icon'), `${path}.icon`, ICON_RULE, issues);
    const confirm = readText(own(value, 'confirm'), `${path}.confirm`,
        { max: BIOME_LIMITS.confirmMaxLength, hint: 'Write the question to ask before running, or remove it to run without asking' }, issues);

    const hasCommand = own(value, 'command') !== undefined;
    const hasGodot = own(value, 'godot') !== undefined;
    if (hasCommand && hasGodot) {
        issues.errors.push(`${path}: has both "command" and "godot". Use only one of them`);
    } else if (!hasCommand && !hasGodot) {
        issues.errors.push(`${path}: needs "command" (a command line to run) or "godot" ("run" or "editor")`);
    }
    const command = readText(own(value, 'command'), `${path}.command`,
        { max: BIOME_LIMITS.commandMaxLength, hint: 'Write the command line to run, like "./gradlew build"' }, issues);
    const godot = readGodotMode(own(value, 'godot'), `${path}.godot`, issues);

    let windowsCommand: string | undefined;
    let useWpilibJdk: boolean | undefined;
    if (hasGodot && !hasCommand) {
        for (const key of SHELL_ONLY_KEYS.filter(candidate => own(value, candidate) !== undefined)) {
            issues.warnings.push(`${path}.${key}: only used together with "command", ignored`);
        }
    } else {
        windowsCommand = readText(own(value, 'windowsCommand'), `${path}.windowsCommand`,
            { max: BIOME_LIMITS.commandMaxLength, hint: 'Write the command line to run on Windows, or remove it to use "command" there too' }, issues);
        useWpilibJdk = readBoolean(own(value, 'useWpilibJdk'), `${path}.useWpilibJdk`, issues);
    }

    const kind: BiomeActionKind | undefined = hasCommand === hasGodot ? undefined : hasCommand ? 'shell' : 'godot';
    const writtenKind = own(value, 'kind');
    if (kind && writtenKind !== undefined && writtenKind !== kind) {
        issues.errors.push(`${path}.kind: ${showValue(writtenKind)} does not fit an action with "${hasCommand ? 'command' : 'godot'}". `
            + 'Remove "kind": it is worked out from the rest of the action');
    }

    if (id === undefined || label === undefined) {
        return undefined;
    }
    if (kind === 'shell' && command !== undefined) {
        return defined<BiomeShellAction>({ kind, id, label, icon, command, windowsCommand, useWpilibJdk, confirm });
    }
    if (kind === 'godot' && godot !== undefined) {
        return defined<BiomeGodotAction>({ kind, id, label, icon, godot, confirm });
    }
    return undefined;
}

function readActions(value: unknown, issues: Issues): BiomeAction[] {
    const actions: BiomeAction[] = [];
    const usedIds = new Map<string, string>();
    readList(value, 'actions', BIOME_LIMITS.maxActions, `[${ACTION_EXAMPLE}]`, issues).forEach((entry, index) => {
        const action = readAction(entry, `actions[${index}]`, usedIds, issues);
        if (action) {
            actions.push(action);
        }
    });
    return actions;
}

/** True for a biome id (or an action id): a lowercase letter, then lowercase letters, digits and dashes, 32 characters at most. */
export function isBiomeId(value: unknown): value is string {
    return typeof value === 'string' && value.length <= ID_RULE.max && ID_RULE.pattern.test(value);
}

/**
 * Validates anything that claims to be a biome manifest and fills in what it leaves out. A manifest is data only: ids,
 * names and patterns are limited to safe characters, text is single-line and length-capped, the prompt is a file name
 * that cannot leave the biome's folder, and unknown fields are dropped. Every problem is reported, not just the first.
 *
 * Parsing the returned value again gives the same value with no warnings.
 */
export function parseBiomeManifest(input: unknown): ParseResult<BiomeManifest> {
    if (!isJsonObject(input)) {
        return { ok: false, errors: [`Biome manifest must be a JSON object like { "id": "my-biome", "name": "My Biome", "color": "#7c5cff" }, not ${showValue(input)}`] };
    }
    const issues: Issues = { errors: [], warnings: [] };
    warnUnknownKeys(input, MANIFEST_KEYS, '', issues);

    const id = readWord(own(input, 'id'), 'id', ID_RULE, issues, 'Give the biome a short lowercase id, like "godot"');
    const name = readText(own(input, 'name'), 'name', { max: BIOME_LIMITS.nameMaxLength, required: true, hint: 'Give the biome a name, like "Godot"' }, issues);
    const tagline = readText(own(input, 'tagline'), 'tagline', { max: BIOME_LIMITS.taglineMaxLength, allowEmpty: true }, issues);
    const icon = readOptionalWord(own(input, 'icon'), 'icon', ICON_RULE, issues);
    const color = readColor(own(input, 'color'), 'color', issues);
    const defaultTheme = readOptionalWord(own(input, 'defaultTheme'), 'defaultTheme', THEME_ID_RULE, issues);
    const detect = readStrings(own(input, 'detect'), 'detect', BIOME_LIMITS.maxDetectPatterns, '["project.godot"]', issues,
        (entry, entryPath) => readDetectPattern(entry, entryPath, issues));
    // Extension ids are not case-sensitive, and Theia compares them in lowercase.
    const extensions = readStrings(own(input, 'extensions'), 'extensions', BIOME_LIMITS.maxExtensions, '["redhat.java"]', issues,
        (entry, entryPath) => readWord(entry, entryPath, EXTENSION_ID_RULE, issues)?.toLowerCase());
    const agent = readAgent(own(input, 'agent'), issues);
    const actions = readActions(own(input, 'actions'), issues);

    if (issues.errors.length > 0 || id === undefined || name === undefined || color === undefined) {
        return { ok: false, errors: issues.errors };
    }
    const manifest = defined<BiomeManifest>({
        id, name, tagline: tagline ?? '', icon: icon ?? DEFAULT_BIOME_ICON, color, defaultTheme, detect, extensions, agent, actions
    });
    return { ok: true, value: manifest, warnings: issues.warnings };
}

function readPromptAppend(value: unknown, issues: Issues): string | undefined {
    if (value === undefined) {
        return undefined;
    }
    if (typeof value !== 'string') {
        issues.errors.push(`promptAppend: ${showValue(value)} is not text`);
        return undefined;
    }
    if (UNSAFE_IN_PROMPT.test(value)) {
        issues.errors.push('promptAppend: contains control characters. Only line breaks and tabs are allowed');
        return undefined;
    }
    const text = value.trim();
    const length = countCharacters(text);
    if (length > BIOME_LIMITS.promptAppendMaxLength) {
        issues.errors.push(`promptAppend: is ${length} characters long, the limit is ${BIOME_LIMITS.promptAppendMaxLength}`);
        return undefined;
    }
    // Nothing to add is the same as not setting it.
    return text === '' ? undefined : text;
}

/**
 * Validates the contents of a project's `.locker/locker-biome.json`. Both fields are optional. `biome` is only checked
 * for its form: whether a biome with that id is installed is for the caller to decide.
 */
export function parseProjectOverride(input: unknown): ParseResult<ProjectBiomeOverride> {
    if (!isJsonObject(input)) {
        return { ok: false, errors: [`Project biome file must be a JSON object like { "biome": "godot" }, not ${showValue(input)}`] };
    }
    const issues: Issues = { errors: [], warnings: [] };
    warnUnknownKeys(input, OVERRIDE_KEYS, '', issues);

    const rawBiome = own(input, 'biome');
    let biome: string | undefined;
    if (isBiomeId(rawBiome)) {
        biome = rawBiome;
    } else if (rawBiome !== undefined) {
        issues.errors.push(`biome: ${showValue(rawBiome)} is not a biome id. Use the id of a biome, like "godot"`);
    }
    const promptAppend = readPromptAppend(own(input, 'promptAppend'), issues);

    if (issues.errors.length > 0) {
        return { ok: false, errors: issues.errors };
    }
    return { ok: true, value: defined<ProjectBiomeOverride>({ biome, promptAppend }), warnings: issues.warnings };
}

/** Never throws: text that is too large or is not JSON comes back as an error that starts with `subject`. */
function parseJson(text: string, subject: string): ParseResult<unknown> {
    if (typeof text !== 'string') {
        return { ok: false, errors: [`${subject} is not text`] };
    }
    if (text.length > BIOME_LIMITS.maxFileLength) {
        return { ok: false, errors: [`${subject} is too large (the limit is ${BIOME_LIMITS.maxFileLength / 1024} KB)`] };
    }
    try {
        // A leading byte order mark is common in files saved on Windows and is not valid JSON.
        return { ok: true, value: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text), warnings: [] };
    } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        return { ok: false, errors: [`${subject} is not valid JSON: ${printable(detail.slice(0, 200))}`] };
    }
}

/** Parses the text of a biome's `manifest.json`. Never throws: bad JSON and oversized files come back as errors. */
export function parseBiomeManifestJson(text: string): ParseResult<BiomeManifest> {
    const json = parseJson(text, 'Biome manifest');
    return json.ok ? parseBiomeManifest(json.value) : json;
}

/** Parses the text of a project's `.locker/locker-biome.json`. Never throws: bad JSON and oversized files come back as errors. */
export function parseProjectOverrideJson(text: string): ParseResult<ProjectBiomeOverride> {
    const json = parseJson(text, 'Project biome file');
    return json.ok ? parseProjectOverride(json.value) : json;
}
