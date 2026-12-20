/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/**
 * The two tools Locker's agent edits files with. The same planning code runs for the preview in the
 * approval card and for the edit itself, so what the user approves is what gets written.
 */
export const LOCKER_WRITE_FILE_TOOL_ID = 'locker_writeFile';
export const LOCKER_EDIT_FILE_TOOL_ID = 'locker_editFile';

/** Files bigger than this are not written in one go: a model that sends this much has usually gone wrong. */
export const MAX_WRITE_CHARACTERS = 1024 * 1024;

/** Replace one exact piece of text in a file. */
export interface TextEdit {
    oldText: string;
    newText: string;
    /** Replace every occurrence. Without it, `oldText` must occur exactly once. */
    replaceAll?: boolean;
}

export interface WriteFileArguments {
    path: string;
    content: string;
}

export interface EditFileArguments {
    path: string;
    edits: TextEdit[];
}

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** The contract of Theia's content replacers, so the real one can be passed in and tests can use a plain one. */
export interface TextReplacer {
    applyReplacements(original: string, replacements: { oldContent: string; newContent: string; multiple?: boolean }[]): { updatedContent: string; errors: string[] };
}

export type EditPlan =
    | {
        ok: true;
        /** `none` when the file already has the requested content. */
        change: 'create' | 'modify' | 'none';
        before: string;
        after: string;
    }
    | { ok: false; error: string };

/** Locker's tools that change files. To the user they are one permission: "may the agent change files?". */
export const LOCKER_EDIT_TOOL_IDS: readonly string[] = [LOCKER_EDIT_FILE_TOOL_ID, LOCKER_WRITE_FILE_TOOL_ID];

export function isEditTool(toolName: string | undefined): boolean {
    return toolName !== undefined && LOCKER_EDIT_TOOL_IDS.includes(toolName);
}

/** Reads the arguments of {@link LOCKER_WRITE_FILE_TOOL_ID}. Fails while the model is still streaming them. */
export function parseWriteFileArguments(argString: string | undefined): Parsed<WriteFileArguments> {
    const parsed = parseObject(argString);
    if (!parsed.ok) {
        return parsed;
    }
    const path = readPath(parsed.value);
    const content = firstString(parsed.value, 'content', 'text', 'contents');
    if (!path) {
        return { ok: false, error: 'Missing "path": the file to write.' };
    }
    if (content === undefined) {
        return { ok: false, error: 'Missing "content": the full text of the file.' };
    }
    return { ok: true, value: { path, content } };
}

/**
 * Reads the arguments of {@link LOCKER_EDIT_FILE_TOOL_ID}. Models differ in the names they pick, so the
 * common spellings of each field are accepted.
 */
export function parseEditFileArguments(argString: string | undefined): Parsed<EditFileArguments> {
    const parsed = parseObject(argString);
    if (!parsed.ok) {
        return parsed;
    }
    const path = readPath(parsed.value);
    if (!path) {
        return { ok: false, error: 'Missing "path": the file to edit.' };
    }
    let rawEdits: unknown = parsed.value.edits ?? parsed.value.replacements;
    if (typeof rawEdits === 'string') {
        try {
            rawEdits = JSON.parse(rawEdits);
        } catch {
            return { ok: false, error: '"edits" must be a list of { "oldText", "newText" } objects.' };
        }
    }
    if (rawEdits === undefined && firstString(parsed.value, 'oldText', 'old_text', 'old_string', 'oldContent') !== undefined) {
        // A single edit given without the list around it.
        rawEdits = [parsed.value];
    }
    if (isRecord(rawEdits)) {
        rawEdits = [rawEdits];
    }
    if (!Array.isArray(rawEdits) || rawEdits.length === 0) {
        return { ok: false, error: 'Missing "edits": a list of { "oldText", "newText" } objects.' };
    }
    const edits: TextEdit[] = [];
    for (const [index, raw] of rawEdits.entries()) {
        if (!isRecord(raw)) {
            return { ok: false, error: `Edit ${index + 1} is not an object with "oldText" and "newText".` };
        }
        const oldText = firstString(raw, 'oldText', 'old_text', 'old_string', 'oldContent');
        const newText = firstString(raw, 'newText', 'new_text', 'new_string', 'newContent');
        if (oldText === undefined || newText === undefined) {
            return { ok: false, error: `Edit ${index + 1} needs both "oldText" and "newText".` };
        }
        const replaceAll = raw.replaceAll === true || raw.replace_all === true || raw.multiple === true;
        edits.push(replaceAll ? { oldText, newText, replaceAll } : { oldText, newText });
    }
    return { ok: true, value: { path, edits } };
}

/**
 * Why a call to an edit tool cannot work whatever is in the project: its arguments cannot be read. `undefined`
 * when they can (the file may still say no later). Asking the user to approve such a call would be asking
 * them to approve nothing, so it can go straight to its handler, which reads the arguments the same way,
 * writes nothing and tells the model what was wrong.
 */
export function unreadableEditCall(toolName: string | undefined, argString: string | undefined): string | undefined {
    const parsed = toolName === LOCKER_WRITE_FILE_TOOL_ID ? parseWriteFileArguments(argString)
        : toolName === LOCKER_EDIT_FILE_TOOL_ID ? parseEditFileArguments(argString)
            : undefined;
    return parsed && !parsed.ok ? parsed.error : undefined;
}

/** Works out what writing `args.content` would do. `existing` is `undefined` when there is no such file yet. */
export function planWrite(existing: string | undefined, args: WriteFileArguments): EditPlan {
    if (args.content.length > MAX_WRITE_CHARACTERS) {
        return { ok: false, error: `The content is too large to write in one call (${args.content.length} characters). Write the file in smaller parts.` };
    }
    if (existing === undefined) {
        return { ok: true, change: 'create', before: '', after: args.content };
    }
    if (!isText(existing)) {
        return { ok: false, error: notTextError(args.path) };
    }
    return { ok: true, change: existing === args.content ? 'none' : 'modify', before: existing, after: args.content };
}

/** Works out what applying `args.edits` would do. `existing` is `undefined` when there is no such file. */
export function planEdit(existing: string | undefined, args: EditFileArguments, replacer: TextReplacer): EditPlan {
    if (existing === undefined) {
        return { ok: false, error: `The file ${args.path} does not exist. Use ${LOCKER_WRITE_FILE_TOOL_ID} to create it.` };
    }
    const emptyIndex = args.edits.findIndex(edit => edit.oldText === '');
    if (emptyIndex >= 0) {
        return {
            ok: false,
            error: `Edit ${emptyIndex + 1} has an empty "oldText". Give the exact text to replace, or use ${LOCKER_WRITE_FILE_TOOL_ID} to replace the whole file.`
        };
    }
    if (!isText(existing)) {
        return { ok: false, error: notTextError(args.path) };
    }
    // One edit at a time, so that each is checked against the text the edits before it have left.
    let content = existing;
    for (const [index, edit] of args.edits.entries()) {
        const candidates = looseLineMatches(content, edit.oldText);
        if (candidates > 1) {
            // The replacer would settle for the first of these lines, which may not be the one that was meant.
            const advice = edit.replaceAll
                ? 'To replace every one of them, copy the text exactly as it is in the file, with its spaces and tabs.'
                : 'Copy the text exactly as it is in the file, with enough surrounding lines to make it unique.';
            return {
                ok: false,
                error: `Edit ${index + 1}: the "oldText" is not in the file exactly as given, and ${candidates} lines match it when spaces and tabs are ignored, ` +
                    `so it is not clear which one is meant. Nothing was changed. Read the file again. ${advice}`
            };
        }
        const { updatedContent, errors } = replacer.applyReplacements(content, [{
            oldContent: edit.oldText,
            newContent: edit.newText,
            ...(edit.replaceAll ? { multiple: true } : {})
        }]);
        if (errors.length > 0) {
            return {
                ok: false,
                error: `${errors.join(' ')} Nothing was changed. Read the file again and copy the text to replace exactly, with enough surrounding lines to make it unique.`
            };
        }
        content = updatedContent;
    }
    if (content.length > MAX_WRITE_CHARACTERS) {
        return { ok: false, error: 'The file would become too large. Nothing was changed.' };
    }
    return { ok: true, change: content === existing ? 'none' : 'modify', before: existing, after: content };
}

/**
 * Whether a file's content, as it was read, is text. A file with a NUL character in it is a binary file (an
 * image, a program, a database): it does not survive being read as text and written back.
 */
export function isText(content: string): boolean {
    return !content.includes('\u0000');
}

function notTextError(path: string): string {
    return `${path} is not a text file, so it cannot be edited here without damaging it. Nothing was changed.`;
}

/**
 * How many lines `oldText` could mean when it is not in the file as given and only matches with the spaces
 * and tabs around it ignored. 0 when it is in the file as given, line endings aside, or is not a single line.
 */
export function looseLineMatches(content: string, oldText: string): number {
    const sameLineEndings = (text: string): string => text.replace(/\r\n?/g, '\n');
    if (content.includes(oldText) || sameLineEndings(content).includes(sameLineEndings(oldText))) {
        return 0;
    }
    const wanted = oldText.trim();
    return content.split(/\r\n|\r|\n/).filter(line => line.trim() === wanted).length;
}

function parseObject(argString: string | undefined): Parsed<Record<string, unknown>> {
    if (!argString || !argString.trim()) {
        return { ok: false, error: 'No arguments were given.' };
    }
    try {
        const value: unknown = JSON.parse(argString);
        return isRecord(value) ? { ok: true, value } : { ok: false, error: 'The arguments must be a JSON object.' };
    } catch {
        return { ok: false, error: 'The arguments are not valid JSON.' };
    }
}

function readPath(value: Record<string, unknown>): string | undefined {
    const path = firstString(value, 'path', 'file', 'file_path', 'filePath');
    return path?.trim() ? path.trim() : undefined;
}

function firstString(value: Record<string, unknown>, ...keys: string[]): string | undefined {
    for (const key of keys) {
        const candidate = value[key];
        if (typeof candidate === 'string') {
            return candidate;
        }
    }
    return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}
