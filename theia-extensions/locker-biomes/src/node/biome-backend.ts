// SPDX-License-Identifier: MIT

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { detectBiomes } from '../common/biome-detect.js';
import { BiomeAction, LoadedBiome } from '../common/biome-manifest.js';
import { BiomeActionPlan, BiomeCatalog, BiomeToolCallOptions, BiomeToolInfo, WorkspaceBiomes } from '../common/biome-protocol.js';
import { BiomeTool } from '../common/biome-tool.js';
import { loadBuiltinBiomes, loadProjectOverride } from './biome-loader.js';
import { BiomePathEnvironment, biomeDirCandidates, findBiomesDir } from './biome-paths.js';
import { scanWorkspace } from './biome-scan.js';
import { createFrcTools, detectFrcProject, WpilibInstallOptions } from './frc/index.js';
import { createGodotTools, detectGodotProject, findGodotExecutable, godotCommandLine } from './godot/index.js';

export interface BiomeBackendOptions {
    /** Where the built-in biomes are. Default: found with `findBiomesDir`. */
    biomesDir?: string;
    paths?: BiomePathEnvironment;
    /** Replaces the built-in tools, for tests. */
    tools?: BiomeTool[];
    /** Where to look for WPILib installs, for tests. */
    wpilib?: WpilibInstallOptions;
    /** The environment tools and actions start from. Default `process.env`. */
    env?: NodeJS.ProcessEnv;
    /** Removes what processes started by a tool must not see. Default: nothing is removed. */
    scrubEnvironment?: (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
    platform?: NodeJS.Platform;
    /** Folder for the launcher script that `godotProgram` writes. Without one, no script is written. */
    launcherDir?: string;
}

/** Longest text a tool may hand to the model. The tools keep well below it; this is the backstop. */
export const MAX_TOOL_RESULT_CHARS = 24_000;

const NO_FOLDER = 'Error: no project folder is open, so this tool has nothing to look at. Ask the user to open their project folder.';

function errorText(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Quotes one argument for a POSIX shell, or for cmd/PowerShell on Windows, only when it needs it. */
export function quoteArgument(argument: string, platform: NodeJS.Platform = process.platform): string {
    if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(argument)) {
        return argument;
    }
    if (platform === 'win32') {
        return `"${argument.replace(/"/g, '\\"')}"`;
    }
    return `'${argument.replace(/'/g, "'\\''")}'`;
}

/**
 * The backend half of the biome system without anything from the IDE framework: which biomes exist, what a folder
 * looks like, running a biome's tools, and working out how to run its action buttons.
 */
export class BiomeBackend {

    protected readonly tools: Map<string, BiomeTool>;
    protected readonly env: NodeJS.ProcessEnv;
    protected readonly platform: NodeJS.Platform;
    protected loaded: LoadedBiome[] | undefined;
    /** The Godot binary of the most recent call. The Godot tools read it when they run. */
    protected godotPath: string | undefined;

    constructor(protected readonly options: BiomeBackendOptions = {}) {
        this.env = options.env ?? process.env;
        this.platform = options.platform ?? process.platform;
        const tools = options.tools ?? [
            ...createFrcTools({ install: options.wpilib }),
            ...createGodotTools({ godotPath: () => this.godotPath ?? this.env.LOCKER_GODOT_PATH })
        ];
        this.tools = new Map(tools.map(tool => [tool.name, tool]));
    }

    /** Reads the biomes from disk again each time, so a changed manifest shows after the window reloads. */
    async getCatalog(): Promise<BiomeCatalog> {
        const problems: string[] = [];
        const dir = this.options.biomesDir ?? await findBiomesDir(this.options.paths);
        if (!dir) {
            this.loaded = [];
            const tried = biomeDirCandidates(this.options.paths).join(', ');
            return { biomes: [], tools: [], problems: [`The built-in biomes were not found (looked in ${tried}). Only the General biome is available.`] };
        }
        const { biomes, problems: loadProblems } = await loadBuiltinBiomes(dir);
        problems.push(...loadProblems);
        for (const biome of biomes) {
            const { id, agent } = biome.manifest;
            const unknown = agent.tools.filter(name => !this.tools.has(name));
            if (unknown.length > 0) {
                const names = unknown.map(name => `"${name}"`).join(', ');
                const one = unknown.length === 1;
                problems.push(`${id}/manifest.json: ${names} ${one ? 'is not a tool' : 'are not tools'} Locker has, so the agent does not get ${one ? 'it' : 'them'}`);
                agent.tools = agent.tools.filter(name => this.tools.has(name));
            }
        }
        this.loaded = biomes;
        const used = new Set(biomes.flatMap(biome => biome.manifest.agent.tools));
        const tools: BiomeToolInfo[] = [...this.tools.values()]
            .filter(tool => used.has(tool.name))
            .map(({ name, description, parameters, readOnly }) => ({ name, description, parameters, readOnly }));
        return { biomes: biomes.map(({ manifest, prompt }) => ({ manifest, prompt })), tools, problems };
    }

    protected async biomes(): Promise<LoadedBiome[]> {
        if (!this.loaded) {
            await this.getCatalog();
        }
        return this.loaded ?? [];
    }

    async inspectWorkspace(workspaceRoot: string): Promise<WorkspaceBiomes> {
        if (typeof workspaceRoot !== 'string' || !path.isAbsolute(workspaceRoot)) {
            return { matches: [], problems: [] };
        }
        try {
            const biomes = await this.biomes();
            const [scan, project] = await Promise.all([scanWorkspace(workspaceRoot), loadProjectOverride(workspaceRoot)]);
            const matches = detectBiomes(biomes.map(biome => biome.manifest), scan.paths);
            const problems = [...project.problems];
            let override = project.override;
            if (override?.biome && !biomes.some(biome => biome.manifest.id === override?.biome)) {
                problems.push(`.locker/locker-biome.json: there is no biome called "${override.biome}", so that choice is ignored`);
                override = { ...override, biome: undefined };
            }
            return { matches, override, problems };
        } catch (error) {
            return { matches: [], problems: [`This folder could not be checked for a biome: ${errorText(error)}`] };
        }
    }

    /** The environment for processes a tool starts. */
    protected toolEnvironment(options: BiomeToolCallOptions): NodeJS.ProcessEnv {
        return options.keepProviderKeys || !this.options.scrubEnvironment ? this.env : this.options.scrubEnvironment(this.env);
    }

    async callTool(name: string, args: Record<string, unknown> | undefined, options: BiomeToolCallOptions, signal?: AbortSignal): Promise<string> {
        const tool = this.tools.get(name);
        if (!tool) {
            return `Error: there is no biome tool called "${name}".`;
        }
        if (typeof options?.workspaceRoot !== 'string' || !path.isAbsolute(options.workspaceRoot)) {
            return NO_FOLDER;
        }
        this.godotPath = options.godotPath?.trim() || undefined;
        let text: string;
        try {
            const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
            text = await tool.handler(input, { workspaceRoot: options.workspaceRoot, signal, env: this.toolEnvironment(options) });
        } catch (error) {
            text = `Error: ${errorText(error)}`;
        }
        if (typeof text !== 'string') {
            return 'Error: the tool returned nothing.';
        }
        return text.length > MAX_TOOL_RESULT_CHARS ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n… (cut: the result was ${text.length} characters long)` : text;
    }

    async planAction(biomeId: string, actionId: string, options: BiomeToolCallOptions): Promise<BiomeActionPlan> {
        const biome = (await this.biomes()).find(candidate => candidate.manifest.id === biomeId);
        const action = biome?.manifest.actions.find(candidate => candidate.id === actionId);
        if (!action) {
            return { ok: false, message: 'This button is not part of the biome any more. Reload the window to refresh the biome bar.' };
        }
        if (typeof options?.workspaceRoot !== 'string' || !path.isAbsolute(options.workspaceRoot)) {
            return { ok: false, message: 'Open your project folder first.' };
        }
        try {
            return action.kind === 'shell' ? await this.planShellAction(action, options) : await this.planGodotAction(action, options);
        } catch (error) {
            return { ok: false, message: `"${action.label}" could not be prepared: ${errorText(error)}` };
        }
    }

    protected async planShellAction(action: BiomeAction & { kind: 'shell' }, options: BiomeToolCallOptions): Promise<BiomeActionPlan> {
        const command = this.platform === 'win32' && action.windowsCommand ? action.windowsCommand : action.command;
        if (!action.useWpilibJdk) {
            return { ok: true, cwd: options.workspaceRoot, command };
        }
        const project = await detectFrcProject(options.workspaceRoot, this.options.wpilib);
        if (!project) {
            return {
                ok: false,
                message: 'No FRC robot project was found in this folder or its direct sub-folders ' +
                    '(looked for .wpilib/wpilib_preferences.json or a build.gradle that uses GradleRIO).'
            };
        }
        const match = project.wpilibInstall;
        const jdk = match?.install.jdkPath;
        if (!match || !jdk) {
            return { ok: true, cwd: project.projectRoot, command, note: 'No WPILib JDK was found, so the Java already on this computer is used.' };
        }
        const pathName = Object.keys(this.env).find(name => name.toLowerCase() === 'path') ?? 'PATH';
        const env = { JAVA_HOME: jdk, [pathName]: `${path.join(jdk, 'bin')}${path.delimiter}${this.env[pathName] ?? ''}` };
        const note = match.isFallback && project.projectYear
            ? `WPILib ${project.projectYear} is not installed, so the JDK of WPILib ${match.install.year} is used.`
            : `Using the JDK of WPILib ${match.install.year}.`;
        // A shell's start-up files may set JAVA_HOME again after the terminal's environment is applied (version
        // managers do), so the command line names the JDK too. Gradle's wrapper takes its Java from JAVA_HOME.
        const pinned = this.platform === 'win32' ? command : `JAVA_HOME=${quoteArgument(jdk, this.platform)} ${command}`;
        return { ok: true, cwd: project.projectRoot, command: pinned, env, note };
    }

    protected async planGodotAction(action: BiomeAction & { kind: 'godot' }, options: BiomeToolCallOptions): Promise<BiomeActionPlan> {
        const project = await detectGodotProject(options.workspaceRoot);
        if (!project) {
            return { ok: false, message: 'No Godot project was found: there is no project.godot in this folder or its direct sub-folders.' };
        }
        const executable = await findGodotExecutable({ configuredPath: options.godotPath?.trim() || this.env.LOCKER_GODOT_PATH, env: this.env });
        if (!executable) {
            return {
                ok: false,
                message: 'Godot was not found on this computer. Install Godot 4 (the Flatpak works too), or set where it is in Settings: search for "Godot".'
            };
        }
        const godotArgs = action.godot === 'editor' ? ['--editor', '--path', project.projectDir] : ['--path', project.projectDir];
        const line = godotCommandLine(executable, godotArgs, [project.projectDir]);
        const command = [line.command, ...line.args].map(argument => quoteArgument(argument, this.platform)).join(' ');
        return { ok: true, cwd: project.projectDir, command };
    }

    /**
     * One path that starts Godot. A Godot that is a plain program is that path. The Flatpak is started through
     * `flatpak run`, which tools that expect a single program cannot do, so it gets a launcher script.
     */
    async godotProgram(options: BiomeToolCallOptions): Promise<string | undefined> {
        const executable = await findGodotExecutable({ configuredPath: options.godotPath?.trim() || this.env.LOCKER_GODOT_PATH, env: this.env });
        if (!executable) {
            return undefined;
        }
        if (executable.baseArgs.length === 0) {
            return path.isAbsolute(executable.command) ? executable.command : undefined;
        }
        const dir = this.options.launcherDir;
        if (!dir || this.platform === 'win32') {
            return undefined;
        }
        const start = [executable.command, ...executable.baseArgs].map(argument => quoteArgument(argument, this.platform)).join(' ');
        const script = `#!/bin/sh\n# Written by Locker. Starts Godot for tools that need the path of one program.\nexec ${start} "$@"\n`;
        const file = path.join(dir, 'godot');
        try {
            const existing = await fs.readFile(file, 'utf8').catch(() => undefined);
            if (existing !== script) {
                await fs.mkdir(dir, { recursive: true });
                await fs.writeFile(file, script, { mode: 0o755 });
            }
            await fs.chmod(file, 0o755);
            return file;
        } catch {
            return undefined;
        }
    }
}
