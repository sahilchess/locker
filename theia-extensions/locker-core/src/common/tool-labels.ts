/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { LOCKER_EDIT_FILE_TOOL_ID, LOCKER_WRITE_FILE_TOOL_ID } from './edit-plan.js';

/** How one step of the agent reads in the activity timeline: "Read src/main.ts", "Searched for "PID"". */
export interface ToolLabel {
    /** Shown once the step has finished, e.g. "Read". */
    done: string;
    /** Shown while the step runs, e.g. "Reading". */
    doing: string;
    /** What the step acted on: a path, a search text, a command. Empty when there is nothing useful to show. */
    target: string;
    /** A codicon name without the `codicon-` prefix. */
    icon: string;
    /** Reads how the step went out of what the tool returned. Only for tools that can say. */
    outcome?: (result: string) => ToolOutcome | undefined;
}

/** How a finished step went, in a word or two after its line: "build passed", "2 errors". */
export interface ToolOutcome {
    text: string;
    /** `false` marks the step as needing attention. */
    ok: boolean;
}

export interface ToolLabelSpec {
    done: string;
    doing: string;
    icon: string;
    /** Reads how the step went out of what the tool returned, e.g. whether a build passed. */
    outcome?: (result: string) => ToolOutcome | undefined;
    /** The argument that names what the tool acts on. Several names are tried in order. */
    targetArgument?: string | readonly string[];
    /** Paths are shortened from the front so the file name stays visible; text from the back. */
    targetKind?: 'path' | 'text';
    /** Put the target in quotes, for search texts. */
    quoted?: boolean;
    /** Shown when the call has no target argument. */
    fallbackTarget?: string;
}

const MAX_TARGET_LENGTH = 72;

const LABELS: ReadonlyMap<string, ToolLabelSpec> = new Map<string, ToolLabelSpec>([
    ['getFileContent', { done: 'Read', doing: 'Reading', icon: 'file', targetArgument: 'file', targetKind: 'path' }],
    ['getWorkspaceFileList', { done: 'Listed', doing: 'Listing', icon: 'folder-opened', targetArgument: 'path', targetKind: 'path', fallbackTarget: 'the project folder' }],
    ['getWorkspaceDirectoryStructure', {
        done: 'Listed the folders of', doing: 'Listing the folders of', icon: 'list-tree', targetArgument: 'root', targetKind: 'path', fallbackTarget: 'the project'
    }],
    ['findFilesByPattern', { done: 'Looked for files matching', doing: 'Looking for files matching', icon: 'search', targetArgument: 'pattern' }],
    ['searchInWorkspace', { done: 'Searched for', doing: 'Searching for', icon: 'search', targetArgument: 'query', quoted: true }],
    ['getFileDiagnostics', { done: 'Checked for problems in', doing: 'Checking for problems in', icon: 'warning', targetArgument: 'file', targetKind: 'path' }],
    ['context_addFile', { done: 'Added to the chat context:', doing: 'Adding to the chat context:', icon: 'pin', targetArgument: 'filesToAdd', targetKind: 'path' }],
    ['listTasks', { done: 'Listed the tasks', doing: 'Listing the tasks', icon: 'checklist' }],
    ['runTask', { done: 'Ran the task', doing: 'Running the task', icon: 'play', targetArgument: 'taskName' }],
    ['todoWrite', { done: 'Updated the plan', doing: 'Updating the plan', icon: 'checklist' }],
    ['shellExecute', { done: 'Ran', doing: 'Running', icon: 'terminal', targetArgument: 'command' }],
    [LOCKER_EDIT_FILE_TOOL_ID, { done: 'Edited', doing: 'Editing', icon: 'edit', targetArgument: ['path', 'file', 'file_path', 'filePath'], targetKind: 'path' }],
    [LOCKER_WRITE_FILE_TOOL_ID, { done: 'Wrote', doing: 'Writing', icon: 'new-file', targetArgument: ['path', 'file', 'file_path', 'filePath'], targetKind: 'path' }]
]);

/** Whether there is a plain-language name for this tool, built in or given in `extra`. */
export function hasToolLabel(toolName: string | undefined, extra?: ReadonlyMap<string, ToolLabelSpec>): boolean {
    return !!toolName && (LABELS.has(toolName) || !!extra?.has(toolName));
}

/**
 * Describes a tool call in plain words. `extra` adds or replaces labels, which is how biomes name their own
 * tools. A tool nobody has described still gets a readable line: "Used some_tool".
 */
export function describeToolCall(toolName: string | undefined, argString: string | undefined, extra?: ReadonlyMap<string, ToolLabelSpec>): ToolLabel {
    const name = toolName ?? '';
    const spec = extra?.get(name) ?? LABELS.get(name);
    if (!spec) {
        return { done: 'Used', doing: 'Using', target: name || 'a tool', icon: 'tools' };
    }
    const names = spec.targetArgument === undefined ? [] : typeof spec.targetArgument === 'string' ? [spec.targetArgument] : spec.targetArgument;
    let target = '';
    for (const argument of names) {
        target = readArgument(argString, argument) ?? '';
        if (target) {
            break;
        }
    }
    target = target ? shorten(firstLine(target), spec.targetKind ?? 'text') : spec.fallbackTarget ?? '';
    if (target && spec.quoted) {
        target = `\u201c${target}\u201d`;
    }
    return { done: spec.done, doing: spec.doing, target, icon: spec.icon, outcome: spec.outcome };
}

/** "Read src/main.ts" or "Reading src/main.ts". */
export function formatToolLabel(label: ToolLabel, finished: boolean): string {
    const verb = finished ? label.done : label.doing;
    return label.target ? `${verb} ${label.target}` : verb;
}

/**
 * Reads one string argument from a tool call's JSON arguments. Arguments arrive piece by piece while the
 * model writes them, so this also works on JSON that is not finished yet. A list of strings is summed up
 * as its first entry and a count.
 */
export function readArgument(argString: string | undefined, name: string): string | undefined {
    if (!argString) {
        return undefined;
    }
    try {
        const parsed: unknown = JSON.parse(argString);
        if (!parsed || typeof parsed !== 'object') {
            return undefined;
        }
        const value = (parsed as Record<string, unknown>)[name];
        if (typeof value === 'string') {
            return value;
        }
        if (Array.isArray(value)) {
            const strings = value.filter((entry): entry is string => typeof entry === 'string');
            if (strings.length === 0) {
                return undefined;
            }
            return strings.length === 1 ? strings[0] : `${strings[0]} and ${strings.length - 1} more`;
        }
        return undefined;
    } catch {
        return readUnfinishedArgument(argString, name);
    }
}

/** Finds `"name": "value` in JSON that may stop anywhere, and returns as much of the value as has arrived. */
function readUnfinishedArgument(argString: string, name: string): string | undefined {
    const key = new RegExp(`"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"\\s*:\\s*"`).exec(argString);
    if (!key) {
        return undefined;
    }
    let raw = '';
    for (let index = key.index + key[0].length; index < argString.length; index++) {
        const character = argString[index];
        if (character === '\\') {
            if (index + 1 >= argString.length) {
                break;
            }
            raw += character + argString[++index];
        } else if (character === '"') {
            break;
        } else {
            raw += character;
        }
    }
    // An escape sequence may have only partly arrived, such as a cut-off \u00e9. Drop it and read the rest.
    for (const candidate of [raw, raw.replace(/\\u[0-9a-fA-F]{0,3}$/, '')]) {
        try {
            return JSON.parse(`"${candidate}"`) as string;
        } catch {
            // try the next candidate
        }
    }
    return undefined;
}

function firstLine(text: string): string {
    const trimmed = text.trim();
    const end = trimmed.indexOf('\n');
    return end < 0 ? trimmed : `${trimmed.slice(0, end).trimEnd()} \u2026`;
}

function shorten(text: string, kind: 'path' | 'text'): string {
    if (text.length <= MAX_TARGET_LENGTH) {
        return text;
    }
    return kind === 'path'
        ? `\u2026${text.slice(text.length - MAX_TARGET_LENGTH + 1)}`
        : `${text.slice(0, MAX_TARGET_LENGTH - 1)}\u2026`;
}
