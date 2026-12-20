// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { parseGodotSections, parseStringList, parseStringLiteral } from './godotText.js';
import { listProjectFiles, readFileStart, toResPath } from './projectFiles.js';

export interface GodotAutoload {
    name: string;
    /** `res://` (or `uid://`) path of the script or scene. */
    path: string;
    /** True when the entry has the `*` prefix, i.e. it is reachable as a global by `name`. */
    singleton: boolean;
}

export interface GodotInputAction {
    name: string;
    /** Readable bindings such as `Key A` or `Joypad Button 0`. Best effort. */
    events: string[];
}

/** What `project.godot` itself says. */
export interface GodotProjectSettings {
    name?: string;
    description?: string;
    /** 5 for Godot 4, 4 or lower for Godot 3. */
    configVersion?: number;
    /** Engine version the project was last saved with, from `config/features` (e.g. `4.7`). Godot 3 has none. */
    godotVersion?: string;
    features: string[];
    /** As written: a `res://` path, or a `uid://` reference in newer projects. */
    mainScene?: string;
    autoloads: GodotAutoload[];
    inputActions: GodotInputAction[];
    /** `renderer/rendering_method` (`forward_plus`, `mobile`, `gl_compatibility`), only if the file sets it. */
    renderer?: string;
}

export interface GodotProjectInfo extends GodotProjectSettings {
    /** Absolute folder containing `project.godot`: the workspace root or a direct sub-folder. */
    projectDir: string;
    /** `res://` paths; `addons/` is left out. */
    scenes: string[];
    scripts: string[];
    /** True when the scene/script lists were cut short. */
    filesTruncated: boolean;
    /** Other folders in the workspace that hold a `project.godot` too. */
    otherProjectDirs: string[];
}

export const PROJECT_FILE = 'project.godot';

// Key codes above the printable range, checked against @GlobalScope.Key in Godot 4.7.
const SPECIAL_KEYS: Record<number, string> = {
    4194305: 'Escape', 4194306: 'Tab', 4194308: 'Backspace', 4194309: 'Enter',
    4194319: 'Left', 4194320: 'Up', 4194321: 'Right', 4194322: 'Down',
    4194325: 'Shift', 4194326: 'Ctrl', 4194328: 'Alt'
};
const MOUSE_BUTTONS: Record<number, string> = { 1: 'Left', 2: 'Right', 3: 'Middle', 4: 'Wheel Up', 5: 'Wheel Down' };

function keyName(code: number | undefined): string {
    if (code === undefined) {
        return '?';
    }
    if (code === 32) {
        return 'Space';
    }
    if (code > 32 && code < 127) {
        return String.fromCharCode(code).toUpperCase();
    }
    return SPECIAL_KEYS[code] ?? `code ${code}`;
}

function describeInputEvents(raw: string): string[] {
    const starts = [...raw.matchAll(/Object\((InputEvent\w+)/g)];
    return starts.map((match, index) => {
        const chunk = raw.slice(match.index, starts[index + 1]?.index ?? raw.length);
        const field = (name: string): number | undefined => {
            const found = new RegExp(`"${name}":\\s*(-?[\\d.]+)`).exec(chunk);
            return found ? Number(found[1]) : undefined;
        };
        switch (match[1]) {
            case 'InputEventKey':
                // `scancode` is the Godot 3 name. A field left at 0 means "not set".
                return `Key ${keyName(field('physical_keycode') || field('keycode') || field('scancode') || field('unicode'))}`;
            case 'InputEventMouseButton': {
                const button = field('button_index') ?? 0;
                return `Mouse ${MOUSE_BUTTONS[button] ?? `Button ${button}`}`;
            }
            case 'InputEventJoypadButton':
                return `Joypad Button ${field('button_index') ?? '?'}`;
            case 'InputEventJoypadMotion':
                return `Joypad Axis ${field('axis') ?? '?'}${(field('axis_value') ?? 1) < 0 ? '-' : '+'}`;
            default:
                return match[1].replace(/^InputEvent/, '');
        }
    });
}

/** Parses the text of a `project.godot`. Never throws: unknown or broken parts are left out. */
export function parseProjectGodot(text: string): GodotProjectSettings {
    const settings: GodotProjectSettings = { features: [], autoloads: [], inputActions: [] };
    for (const section of parseGodotSections(text)) {
        for (const [key, value] of section.entries) {
            switch (section.header) {
                case '':
                    if (key === 'config_version' && /^\d+$/.test(value)) {
                        settings.configVersion = Number(value);
                    }
                    break;
                case 'application':
                    if (key === 'config/name') {
                        settings.name = parseStringLiteral(value);
                    } else if (key === 'config/description') {
                        settings.description = parseStringLiteral(value);
                    } else if (key === 'run/main_scene') {
                        settings.mainScene = parseStringLiteral(value);
                    } else if (key === 'config/features') {
                        settings.features = parseStringList(value);
                        settings.godotVersion = settings.features.find(feature => /^\d+\.\d+/.test(feature));
                    }
                    break;
                case 'autoload': {
                    const target = parseStringLiteral(value);
                    if (target !== undefined) {
                        const singleton = target.startsWith('*');
                        settings.autoloads.push({ name: key, path: singleton ? target.slice(1) : target, singleton });
                    }
                    break;
                }
                case 'input':
                    settings.inputActions.push({ name: key, events: describeInputEvents(value) });
                    break;
                case 'rendering':
                    if (key === 'renderer/rendering_method') {
                        settings.renderer = parseStringLiteral(value);
                    }
                    break;
            }
        }
    }
    return settings;
}

async function exists(file: string): Promise<boolean> {
    try {
        return (await fs.stat(file)).isFile();
    } catch {
        return false;
    }
}

/** Folders holding a `project.godot`: the workspace root first, then its direct sub-folders. */
export async function findGodotProjectDirs(workspaceRoot: string): Promise<string[]> {
    const found: string[] = [];
    if (await exists(path.join(workspaceRoot, PROJECT_FILE))) {
        found.push(workspaceRoot);
    }
    let entries;
    try {
        entries = await fs.readdir(workspaceRoot, { withFileTypes: true });
    } catch {
        return found;
    }
    const folders = entries
        .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
        .map(entry => entry.name)
        .sort();
    for (const folder of folders) {
        if (await exists(path.join(workspaceRoot, folder, PROJECT_FILE))) {
            found.push(path.join(workspaceRoot, folder));
        }
    }
    return found;
}

const UID_PATTERN = /uid:\/\/[a-z0-9]+/;

/**
 * Maps `uid://` references to `res://` paths. Godot keeps the real table in a binary cache,
 * so this reads the text sources instead: `*.uid` sidecar files and scene/resource headers.
 */
async function resolveUids(projectDir: string, files: string[], wanted: Set<string>): Promise<Map<string, string>> {
    const resolved = new Map<string, string>();
    for (const file of files) {
        if (resolved.size === wanted.size) {
            break;
        }
        const isSidecar = file.endsWith('.uid');
        if (!isSidecar && !/\.(tscn|tres)$/.test(file)) {
            continue;
        }
        const head = await readFileStart(path.join(projectDir, file), 400);
        const uid = head === undefined ? undefined : UID_PATTERN.exec(isSidecar ? head : head.split('\n', 1)[0])?.[0];
        if (uid && wanted.has(uid)) {
            resolved.set(uid, toResPath(isSidecar ? file.slice(0, -'.uid'.length) : file));
        }
    }
    return resolved;
}

/** Reads the Godot project in `workspaceRoot` (or one folder down). Undefined when there is none. */
export async function detectGodotProject(workspaceRoot: string): Promise<GodotProjectInfo | undefined> {
    const [projectDir, ...otherProjectDirs] = await findGodotProjectDirs(workspaceRoot);
    if (projectDir === undefined) {
        return undefined;
    }
    let text = '';
    try {
        text = await fs.readFile(path.join(projectDir, PROJECT_FILE), 'utf8');
    } catch {
        // Unreadable file: still report the project, with empty settings.
    }
    const settings = parseProjectGodot(text);
    const { files, truncated } = await listProjectFiles(projectDir);

    const wanted = new Set([settings.mainScene, ...settings.autoloads.map(autoload => autoload.path)]
        .filter((value): value is string => value !== undefined && value.startsWith('uid://')));
    if (wanted.size > 0) {
        const resolved = await resolveUids(projectDir, files, wanted);
        settings.mainScene = resolved.get(settings.mainScene ?? '') ?? settings.mainScene;
        for (const autoload of settings.autoloads) {
            autoload.path = resolved.get(autoload.path) ?? autoload.path;
        }
    }

    const own = files.filter(file => !file.startsWith('addons/'));
    return {
        ...settings,
        projectDir,
        scenes: own.filter(file => /\.(tscn|scn)$/.test(file)).map(toResPath),
        scripts: own.filter(file => /\.(gd|cs)$/.test(file)).map(toResPath),
        filesTruncated: truncated,
        otherProjectDirs
    };
}

function listWithCap(items: string[], cap: number): string {
    const shown = items.slice(0, cap).join(', ');
    return items.length > cap ? `${shown}, ... (${items.length - cap} more)` : shown;
}

/** Plain-text summary for the model. `installed` describes the Godot found on this machine, if any. */
export function formatProjectInfo(info: GodotProjectInfo, workspaceRoot: string, installed?: string): string {
    const lines: string[] = [];
    const relative = path.relative(workspaceRoot, info.projectDir);
    lines.push(`Godot project: ${info.name ?? '(unnamed)'}`);
    lines.push(`Project folder: ${relative === '' ? 'the workspace root' : `${relative}/ (inside the workspace)`}`);
    // The file tools want paths that start with the name of the folder that is open. Without this line models
    // tend to start them with the name of the game instead, which is not a folder.
    const prefix = [path.basename(workspaceRoot), ...(relative === '' ? [] : relative.split(path.sep))].join('/');
    const example = info.scripts[0] ?? 'res://project.godot';
    lines.push(`File paths: for the file tools, "res://" is "${prefix}/", so ${example} is "${prefix}/${example.replace(/^res:\/\//, '')}"`);
    if (info.description) {
        lines.push(`Description: ${info.description}`);
    }

    const target = info.godotVersion
        ?? (info.configVersion !== undefined && info.configVersion < 5 ? `3.x (config_version ${info.configVersion})` : 'unknown');
    lines.push(`Project Godot version: ${target}${info.features.length > 0 ? ` (features: ${info.features.join(', ')})` : ''}`);
    lines.push(`Installed Godot: ${installed ?? 'not found on this machine'}`);
    if (info.renderer) {
        lines.push(`Renderer: ${info.renderer}`);
    }
    lines.push(`Main scene: ${info.mainScene ?? '(not set)'}`);

    lines.push(info.autoloads.length === 0
        ? 'Autoloads: none'
        : `Autoloads (${info.autoloads.length}): ${info.autoloads
            .map(autoload => `${autoload.name} -> ${autoload.path}${autoload.singleton ? '' : ' (not a global)'}`).join(', ')}`);

    if (info.inputActions.length === 0) {
        lines.push('Input actions: none defined in project.godot (only the built-in ui_* actions exist)');
    } else {
        const actions = info.inputActions.map(action =>
            action.events.length > 0 ? `${action.name} [${action.events.join(', ')}]` : action.name);
        lines.push(`Input actions (${actions.length}): ${listWithCap(actions, 40)}`);
        lines.push('  (the built-in ui_* actions such as ui_accept exist as well)');
    }

    const more = info.filesTruncated ? '+' : '';
    lines.push(`Scenes (${info.scenes.length}${more}): ${listWithCap(info.scenes, 40) || 'none'}`);
    lines.push(`Scripts (${info.scripts.length}${more}): ${listWithCap(info.scripts, 40) || 'none'}`);
    if (info.otherProjectDirs.length > 0) {
        const others = info.otherProjectDirs.map(dir => path.relative(workspaceRoot, dir));
        lines.push(`Other Godot projects in this workspace (ignored by the tools): ${others.join(', ')}`);
    }
    return lines.join('\n');
}
