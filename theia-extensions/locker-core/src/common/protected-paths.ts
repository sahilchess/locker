/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/**
 * Folders the agent's edit tools never write into.
 *
 * The first three hold settings: the app reads project settings from `.theia` and `.vscode`, and Locker
 * reads what a project adds to the agent's instructions from `.locker`. A project's settings can decide what
 * the agent may do without asking, so an agent that could write them could switch off its own approvals.
 * `.git` is Git's own data, where a written hook is a program that runs on the user's next commit.
 */
export const PROTECTED_FOLDERS: readonly string[] = ['.locker', '.theia', '.vscode', '.git'];

/**
 * The protected folder a path is in, or names, if any. Give the path relative to the project folder, so that
 * a project that itself lives below a folder with one of these names is not locked.
 *
 * Names are compared without regard to case, and dots or spaces at the end of a name are ignored, because
 * some file systems treat `.GIT` and `.git.` as `.git`.
 */
export function protectedFolderIn(path: string): string | undefined {
    for (const part of partsOf(path)) {
        const name = part.toLowerCase().replace(/[. ]+$/, '');
        const folder = PROTECTED_FOLDERS.find(candidate => candidate === name);
        if (folder) {
            return folder;
        }
    }
    return undefined;
}

/** What the agent is told when it tries to write into a protected folder. The user reads it too, in the approval card. */
export function protectedFolderMessage(path: string, folder: string): string {
    const why = folder === '.git'
        ? 'that folder is Git\'s own data'
        : 'that folder holds settings, including the ones that decide what the agent may do without asking';
    return `The agent may not change ${path}: it is in ${folder}, and ${why}. If this change is needed, ask the user to make it themselves.`;
}

/** The parts of a path after `.` and `..` are worked out, whichever way the slashes lean. */
function partsOf(path: string): string[] {
    const parts: string[] = [];
    for (const part of path.split(/[\\/]+/)) {
        if (part === '..') {
            parts.pop();
        } else if (part !== '' && part !== '.') {
            parts.push(part);
        }
    }
    return parts;
}
