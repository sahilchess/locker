// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { listProjectFiles, readFileStart } from './projectFiles.js';

// Source assets the editor converts on import; each gets a `<file>.import` sidecar when done.
const IMPORTED_ASSET = /\.(png|jpe?g|webp|svg|bmp|tga|wav|ogg|mp3|ttf|otf|woff2?|glb|gltf|obj)$/i;

/**
 * Says why the project needs Godot's import step before it can be run, or undefined when it
 * looks up to date.
 *
 * Running a project does not import anything: that is the editor's job. A project that was
 * never opened, a new image, or a new `class_name` script (the name is only known once the
 * editor has written it to `.godot/global_script_class_cache.cfg`) all fail at run time with
 * errors that have nothing to do with the user's code.
 */
export async function importReason(projectDir: string): Promise<string | undefined> {
    try {
        await fs.access(path.join(projectDir, '.godot'));
    } catch {
        return 'the project has not been opened in Godot yet (no .godot folder)';
    }
    let classCache = '';
    try {
        classCache = await fs.readFile(path.join(projectDir, '.godot', 'global_script_class_cache.cfg'), 'utf8');
    } catch {
        // No cache yet: every class_name below counts as unregistered.
    }
    const registered = new Set([...classCache.matchAll(/"class": &"([^"]+)"/g)].map(match => match[1]));

    const { files } = await listProjectFiles(projectDir);
    const present = new Set(files);
    for (const file of files) {
        if (IMPORTED_ASSET.test(file) && !present.has(`${file}.import`)) {
            return `${file} has not been imported yet`;
        }
        if (file.endsWith('.gd')) {
            const head = await readFileStart(path.join(projectDir, file), 8192);
            const className = head === undefined ? undefined : /^class_name\s+([A-Za-z_]\w*)/m.exec(head)?.[1];
            if (className && !registered.has(className)) {
                return `the script class ${className} (${file}) is not registered yet`;
            }
        }
    }
    return undefined;
}
