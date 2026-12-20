// SPDX-License-Identifier: MIT

import type { BiomeMatch } from './biome-detect.js';
import type { BiomeManifest, ProjectBiomeOverride } from './biome-manifest.js';
import type { BiomeTool } from './biome-tool.js';

/** Where the window reaches the biome service of the backend. */
export const LOCKER_BIOME_SERVICE_PATH = '/services/locker/biomes';

export const LockerBiomeService = Symbol('LockerBiomeService');

/** A biome as the window needs it: what is in its manifest, and the text it adds to the agent's prompt. */
export interface BiomeInfo {
    manifest: BiomeManifest;
    prompt: string;
}

/** A biome tool without the code that runs it, which stays in the backend. */
export interface BiomeToolInfo {
    name: string;
    description: string;
    parameters: BiomeTool['parameters'];
    /** `false` means the tool changes something or runs code, so the user is asked before each call. */
    readOnly: boolean;
}

/** Everything that ships with Locker: the biomes and the tools they can name. */
export interface BiomeCatalog {
    /** General first, then by name. */
    biomes: BiomeInfo[];
    tools: BiomeToolInfo[];
    /** What was wrong with a biome that could not be loaded. Safe to show to the user. */
    problems: string[];
}

/** What a look at the opened folder found. */
export interface WorkspaceBiomes {
    /** The biomes this folder looks like, best first. Empty when nothing matches. */
    matches: BiomeMatch[];
    /** The project's own `.locker/locker-biome.json`, when it has a valid one. */
    override?: ProjectBiomeOverride;
    /** What was wrong with the project's file. */
    problems: string[];
}

export interface BiomeToolCallOptions {
    /** Absolute path of the folder the user has open. */
    workspaceRoot: string;
    /** Let processes the tool starts see the AI provider keys of the environment. Off unless the user chose so. */
    keepProviderKeys?: boolean;
    /** The Godot binary from the settings, when the user set one. */
    godotPath?: string;
}

/** How to run one of a biome's action buttons in a terminal. */
export type BiomeActionPlan = BiomeActionReady | BiomeActionUnavailable;

export interface BiomeActionReady {
    ok: true;
    /** Folder to run in: the project's own folder, which can be a sub-folder of what the user opened. */
    cwd: string;
    /** One line for the user's shell. */
    command: string;
    /** Variables to set on top of the terminal's own environment. */
    env?: Record<string, string>;
    /** Something the user should know before reading the output, e.g. which JDK is used. */
    note?: string;
}

export interface BiomeActionUnavailable {
    ok: false;
    /** Why the action cannot run, in words for the user. */
    message: string;
}

export interface LockerBiomeService {
    getCatalog(): Promise<BiomeCatalog>;
    /** Looks at the folder for signs of a biome and for the project's own biome file. Never rejects. */
    inspectWorkspace(workspaceRoot: string): Promise<WorkspaceBiomes>;
    /**
     * Runs a biome tool and returns the text for the model. Failures the tool expects come back as text too.
     * A cancellation token as the last argument stops the tool's processes.
     */
    callTool(name: string, args: Record<string, unknown>, options: BiomeToolCallOptions, token?: unknown): Promise<string>;
    /** Works out how to run an action button of a biome for this folder. */
    planAction(biomeId: string, actionId: string, options: BiomeToolCallOptions): Promise<BiomeActionPlan>;
    /**
     * The full path of a program that starts Godot, for tools that want one path and nothing else (the Godot
     * language extension is one). For a Godot installed as a Flatpak this is a small launcher script that Locker
     * writes. `undefined` when Godot was not found.
     */
    godotProgram(options: BiomeToolCallOptions): Promise<string | undefined>;
}
