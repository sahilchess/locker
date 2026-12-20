/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/** Where and how to look for a program. Everything comes from outside, so the search needs no real disk to be tested. */
export interface ProgramSearch {
    /** The environment whose `PATH` is searched (and on Windows its `PATHEXT`). */
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Node's `process.platform` for the computer that is searched. Only `win32` is treated differently. */
    readonly platform: string;
    /** Whether there is a file at this path that can be run. */
    isExecutableFile(path: string): boolean | Promise<boolean>;
}

/** What Windows runs by name when `PATHEXT` is not set. */
const DEFAULT_WINDOWS_EXTENSIONS = '.COM;.EXE;.BAT;.CMD';

/**
 * The full path of the program a shell would start for `name`, or `undefined` when no folder of `PATH` has it.
 * It only looks: the program is never started.
 */
export async function findProgramOnPath(name: string, search: ProgramSearch): Promise<string | undefined> {
    // Only a plain name is looked up. A path would be found, or not, without any search.
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) {
        return undefined;
    }
    const windows = search.platform === 'win32';
    const separator = windows ? '\\' : '/';
    const names = windows ? windowsNames(name, variable(search.env, 'PATHEXT', windows)) : [name];
    for (const folder of pathFolders(variable(search.env, 'PATH', windows), windows)) {
        for (const candidate of names) {
            const path = folder.replace(/[\\/]+$/, '') + separator + candidate;
            if (await search.isExecutableFile(path)) {
                return path;
            }
        }
    }
    return undefined;
}

/** Windows spells its variables any way it likes ("Path"), and a copy of the environment does not hide that. */
function variable(env: Readonly<Record<string, string | undefined>>, name: string, anyCase: boolean): string {
    if (!anyCase) {
        return env[name] ?? '';
    }
    const key = Object.keys(env).find(candidate => candidate.toUpperCase() === name);
    return (key === undefined ? undefined : env[key]) ?? '';
}

/**
 * The folders of a `PATH`, in order. An empty or relative entry means "the folder the shell is in", which is
 * not where the terminal will be, so those are left out.
 */
function pathFolders(path: string, windows: boolean): string[] {
    return path.split(windows ? ';' : ':')
        // Windows allows an entry to be written in quotes.
        .map(entry => windows ? entry.trim().replace(/^"(.*)"$/, '$1') : entry)
        .filter(entry => windows ? /^(?:[a-z]:[\\/]|\\\\)/i.test(entry) : entry.startsWith('/'));
}

/** Windows runs `name.exe`, `name.cmd` and so on for `name`, in the order of `PATHEXT`. A file without one of those endings is not a program there. */
function windowsNames(name: string, pathExt: string): string[] {
    const listed = pathExt.split(';').map(extension => extension.trim().toLowerCase()).filter(extension => /^\.[^.\\/]+$/.test(extension));
    const extensions = listed.length > 0 ? listed : DEFAULT_WINDOWS_EXTENSIONS.toLowerCase().split(';');
    const names = extensions.map(extension => name + extension);
    // A name that already ends like a program is tried as it is first.
    return extensions.some(extension => name.toLowerCase().endsWith(extension)) ? [name, ...names] : names;
}
