// SPDX-License-Identifier: MIT

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { BiomeTool, BiomeToolContext } from '../../common/biome-tool.js';
import { loadApiIndex } from './apiIndex.js';
import { queryApi } from './apiQuery.js';
import { GodotProjectInfo, detectGodotProject, formatProjectInfo } from './detect.js';
import { GodotExecutable, describeGodotExecutable, findGodotExecutable, getGodotVersion } from './godotExecutable.js';
import { runGame } from './runGame.js';
import { parseScene, renderSceneTree } from './sceneTree.js';

export interface GodotToolsOptions {
    /**
     * Path of the Godot binary from the IDE settings. A function is called on every tool call, so
     * a changed setting applies immediately. Default: the `LOCKER_GODOT_PATH` environment variable.
     */
    godotPath?: string | (() => string | undefined);
    /** Where exported class references are cached. Default `~/.cache/locker/godot-docs`. */
    docsCacheDir?: string;
}

const NO_GODOT = 'Godot was not found on this machine. Looked for: the configured path, `godot` and `godot4` on PATH, '
    + 'the Flatpak org.godotengine.Godot, and the usual install folders. Ask the user to install Godot 4 or to set its path.';
const MAX_SCENE_BYTES = 20 * 1024 * 1024;

function noProject(workspaceRoot: string): string {
    return `No Godot project found: there is no project.godot in ${workspaceRoot} or in its direct sub-folders.`;
}

interface ProjectFile {
    absolute: string;
    /** The same file as a `res://` path. */
    res: string;
}

async function isFile(file: string): Promise<boolean> {
    return fs.stat(file).then(stat => stat.isFile(), () => false);
}

/**
 * Resolves a model-supplied path (`scenes/a.tscn`, `res://scenes/a.tscn`, an absolute path) to a
 * file inside the project folder. Undefined when it would point outside it. The file may not exist.
 */
async function resolveInProject(info: GodotProjectInfo, workspaceRoot: string, input: string): Promise<ProjectFile | undefined> {
    const trimmed = input.trim();
    const relativeInput = trimmed.replace(/^res:\/\//, '').replace(/\\/g, '/').replace(/^\/+/, '');
    // Relative to the project first, then to the workspace (they differ when the project is in a sub-folder).
    const candidates = [path.resolve(info.projectDir, relativeInput), path.resolve(workspaceRoot, relativeInput)];
    if (path.isAbsolute(trimmed)) {
        candidates.unshift(path.resolve(trimmed));
    }
    const inside: ProjectFile[] = [];
    for (const absolute of candidates) {
        const relative = path.relative(info.projectDir, absolute);
        if (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)) {
            inside.push({ absolute, res: `res://${relative.split(path.sep).join('/')}` });
        }
    }
    for (const candidate of inside) {
        if (await isFile(candidate.absolute)) {
            return candidate;
        }
    }
    return inside[0];
}

function asString(value: unknown): string {
    return typeof value === 'string' ? value : '';
}

/** Tool handlers must return text for expected failures; this also covers the unexpected ones. */
function guarded(handler: BiomeTool['handler']): BiomeTool['handler'] {
    return async (args, ctx) => {
        try {
            return await handler(args ?? {}, ctx);
        } catch (error) {
            return `Error: ${error instanceof Error ? error.message : String(error)}`;
        }
    };
}

/** Builds the Godot biome's tools. Use `godotTools` unless the IDE has its own settings to pass in. */
export function createGodotTools(options: GodotToolsOptions = {}): BiomeTool[] {
    // Godot is looked for in the environment the IDE gave the call (the one its processes will get), when there is one.
    const findExecutable = (ctx: BiomeToolContext): Promise<GodotExecutable | undefined> => {
        const configured = typeof options.godotPath === 'function' ? options.godotPath() : options.godotPath;
        return findGodotExecutable({ configuredPath: configured ?? (ctx.env ?? process.env).LOCKER_GODOT_PATH, env: ctx.env });
    };

    const projectInfo: BiomeTool = {
        name: 'godot_project_info',
        description: [
            'Summarizes the Godot project in the workspace: name, the Godot version it targets and the version installed on this machine,',
            'renderer, main scene, autoload singletons, input actions with their key bindings, and the scene and script files.',
            'Call it first when working in a Godot project, so that you use the input action and autoload names that really exist',
            'instead of guessing them.'
        ].join(' '),
        parameters: { type: 'object', properties: {} },
        readOnly: true,
        handler: guarded(async (_args, ctx) => {
            const info = await detectGodotProject(ctx.workspaceRoot);
            if (!info) {
                return noProject(ctx.workspaceRoot);
            }
            const executable = await findExecutable(ctx);
            const version = executable ? await getGodotVersion(executable, ctx.env) : undefined;
            const installed = executable
                ? `${version?.label ?? 'version unknown'} (${describeGodotExecutable(executable)})`
                : undefined;
            const lines = [formatProjectInfo(info, ctx.workspaceRoot, installed)];
            const targetMajor = info.godotVersion ? Number(info.godotVersion.split('.')[0]) : info.configVersion !== undefined && info.configVersion < 5 ? 3 : undefined;
            if (version && targetMajor !== undefined && targetMajor !== version.major) {
                lines.push(`Warning: the project is for Godot ${targetMajor} but Godot ${version.major} is installed. Their APIs are not compatible.`);
            }
            return lines.join('\n');
        })
    };

    const api: BiomeTool = {
        name: 'godot_api',
        description: [
            'Looks up the class reference of the Godot version installed on this machine, exported from the engine itself,',
            'so it is exact for that version.',
            'Use it before writing or changing GDScript whenever you are not certain that a class, method, property, signal or constant',
            'exists and what its exact signature is: Godot 3 and Godot 4 APIs differ (KinematicBody2D became CharacterBody2D,',
            'move_and_slide lost its arguments, ...) and your memory may mix them.',
            'Query forms: a class ("CharacterBody2D") for an overview of its members;',
            '"Class.member" ("CharacterBody2D.move_and_slide", "Input.is_action_just_pressed") for the full signature and',
            'documentation of one member, inherited members included;',
            'or a bare name ("is_on_floor", "body_entered") to find the classes that have it.',
            'The first call for a Godot version can take up to about 20 seconds while the reference is exported; later calls are instant.'
        ].join(' '),
        parameters: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Class name, "Class.member", or a bare method/property/signal/constant name.' }
            },
            required: ['query']
        },
        readOnly: true,
        handler: guarded(async (args, ctx) => {
            const query = asString(args.query).trim();
            if (query === '') {
                return 'Error: the "query" parameter is required, e.g. "CharacterBody2D.move_and_slide".';
            }
            const executable = await findExecutable(ctx);
            if (!executable) {
                return NO_GODOT;
            }
            const index = await loadApiIndex({ executable, cacheDir: options.docsCacheDir, signal: ctx.signal, env: ctx.env });
            return queryApi(index, query);
        })
    };

    const sceneTree: BiomeTool = {
        name: 'godot_scene_tree',
        description: [
            'Shows the node tree of a Godot scene file (.tscn) as indented text: each node\'s name, type, attached script,',
            'instanced scene and groups, followed by the signal connections saved in the scene.',
            'Use it before writing node paths ($Node, get_node(), %UniqueName) or changing a scene;',
            'it is much shorter and clearer than the raw .tscn text.'
        ].join(' '),
        parameters: {
            type: 'object',
            properties: {
                path: { type: 'string', description: 'Scene file relative to the project folder, e.g. "scenes/player.tscn" ("res://scenes/player.tscn" also works).' }
            },
            required: ['path']
        },
        readOnly: true,
        handler: guarded(async (args, ctx) => {
            const info = await detectGodotProject(ctx.workspaceRoot);
            if (!info) {
                return noProject(ctx.workspaceRoot);
            }
            const scenes = `Scenes in this project: ${info.scenes.slice(0, 40).join(', ') || 'none'}`;
            const requested = asString(args.path).trim();
            if (requested === '') {
                return `Error: the "path" parameter is required. ${scenes}`;
            }
            const target = await resolveInProject(info, ctx.workspaceRoot, requested);
            if (!target) {
                return `Error: "${requested}" is not a file inside the project folder. ${scenes}`;
            }
            if (!target.res.endsWith('.tscn')) {
                return `Error: ${target.res} is not a text scene. Only .tscn files can be read. ${scenes}`;
            }
            let text: string;
            try {
                if ((await fs.stat(target.absolute)).size > MAX_SCENE_BYTES) {
                    return `Error: ${target.res} is larger than ${MAX_SCENE_BYTES / 1024 / 1024} MB, too big to parse.`;
                }
                text = await fs.readFile(target.absolute, 'utf8');
            } catch {
                return `Error: scene not found: ${target.res}. ${scenes}`;
            }
            const scene = parseScene(text);
            const lines = [`Scene ${target.res} (${scene.nodes.length} nodes)`, renderSceneTree(scene)];
            if (scene.nodes.some(node => node.instance)) {
                lines.push('', 'Nodes marked "instance of" bring in another scene; call this tool on that scene to see its nodes.');
            }
            return lines.join('\n');
        })
    };

    const run: BiomeTool = {
        name: 'godot_run_game',
        description: [
            'Runs the Godot project and reports what happened: whether it started, each script error and warning with its',
            'res://file:line and message (repeats collapsed), and the last lines the game printed.',
            'Use it after changing scripts or scenes to check that everything loads and runs without errors.',
            'By default it runs headless (no window) for 8 seconds of game time, which usually takes a second or two;',
            'no input is pressed, so a clean run does not prove the gameplay is right.',
            'Set headless to false to open the game window for `seconds` so the user can try it.',
            'If the project was never opened in Godot, or has new assets or class_name scripts, Godot\'s import step runs first;',
            'like opening the editor, that creates the .godot folder and .uid/.import files.'
        ].join(' '),
        parameters: {
            type: 'object',
            properties: {
                seconds: { type: 'number', description: 'How long to run, 1 to 120. Game time when headless, real time with a window. Default 8.' },
                headless: { type: 'boolean', description: 'true (default): no window. false: show the game window.' },
                scene: { type: 'string', description: 'Scene to run instead of the main scene, relative to the project folder, e.g. "scenes/player.tscn".' }
            }
        },
        readOnly: false,
        handler: guarded(async (args, ctx) => {
            const info = await detectGodotProject(ctx.workspaceRoot);
            if (!info) {
                return noProject(ctx.workspaceRoot);
            }
            const executable = await findExecutable(ctx);
            if (!executable) {
                return NO_GODOT;
            }
            let scene: string | undefined;
            const requestedScene = asString(args.scene).trim();
            if (requestedScene !== '') {
                const target = await resolveInProject(info, ctx.workspaceRoot, requestedScene);
                if (!target || !await isFile(target.absolute)) {
                    return `Error: scene not found: ${requestedScene}. Scenes in this project: ${info.scenes.slice(0, 40).join(', ') || 'none'}`;
                }
                scene = target.res;
            } else if (!info.mainScene) {
                return 'Error: the project has no main scene (application/run/main_scene is not set in project.godot). Pass "scene" to run a specific scene.';
            }
            const requestedSeconds = Number(args.seconds);
            const result = await runGame({
                projectDir: info.projectDir,
                executable,
                seconds: Number.isFinite(requestedSeconds) && requestedSeconds > 0 ? requestedSeconds : undefined,
                // Only an explicit false (or "false") opens a window.
                headless: !(args.headless === false || args.headless === 'false'),
                scene,
                signal: ctx.signal,
                env: ctx.env
            });
            return result.report;
        })
    };

    return [projectInfo, api, sceneTree, run];
}

/** The Godot biome's agent tools with default settings. */
export const godotTools: BiomeTool[] = createGodotTools();
