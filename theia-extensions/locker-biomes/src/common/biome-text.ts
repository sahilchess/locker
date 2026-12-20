// SPDX-License-Identifier: MIT

/**
 * "an" or "a" for a biome's name: "an FRC project", "a Godot project". Names written in capitals are read letter
 * by letter, so it is the sound of the first letter that counts.
 */
export function indefiniteArticle(name: string): 'a' | 'an' {
    const spelledOut = /^[A-Z]{2,}(?![a-z])/.test(name);
    return (spelledOut ? /^[AEFHILMNORSX]/ : /^[aeiou]/i).test(name) ? 'an' : 'a';
}

/** The last name of a path, for showing which folder is open. Works for both kinds of slashes. */
export function folderName(fsPath: string): string {
    const names = fsPath.split(/[\\/]/).filter(Boolean);
    return names.length > 0 ? names[names.length - 1] : fsPath;
}
