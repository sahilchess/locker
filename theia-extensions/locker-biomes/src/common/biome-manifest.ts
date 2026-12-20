// SPDX-License-Identifier: MIT

/**
 * A biome's `manifest.json` after `parseBiomeManifest` has checked it: every field is present and valid, lists are
 * never missing, and nothing in it is code.
 */
export interface BiomeManifest {
    /** A lowercase letter, then lowercase letters, digits and dashes, e.g. `frc`. Also the name of the biome's folder. */
    id: string;
    /** Shown in the biome picker, e.g. `FRC`. */
    name: string;
    /** One line shown under the name. Empty when the manifest has none. */
    tagline: string;
    /** A codicon class such as `codicon-game`. */
    icon: string;
    /** Accent color as lowercase `#rrggbb`. */
    color: string;
    /** Id of the theme to switch to when the biome is entered, e.g. `pit-lane`. */
    defaultTheme?: string;
    /** Patterns, relative to the opened folder, that mark a project of this kind. See `matchesDetectPattern`. */
    detect: string[];
    /** Open VSX extension ids, as lowercase `publisher.name`. */
    extensions: string[];
    agent: BiomeAgent;
    /** The buttons of the biome bar, in the order they are shown. */
    actions: BiomeAction[];
}

export interface BiomeAgent {
    /** File name, inside the biome's folder, of the text added to the agent's system prompt. */
    prompt: string;
    /** Names of the tools the agent gets in this biome, e.g. `frc_project_info`. */
    tools: string[];
    /** Example requests offered in an empty chat. */
    starterPrompts: string[];
}

export type BiomeActionKind = 'shell' | 'godot';

/** What every action has, whatever it runs. */
export interface BiomeActionBase {
    /** Unique within the biome, e.g. `build`. Same form as a biome id. */
    id: string;
    /** The text on the button. */
    label: string;
    /** A codicon class such as `codicon-play`. */
    icon?: string;
    /** A question to ask before running. The action only runs when the user says yes. */
    confirm?: string;
}

/** Runs a command line in the project folder. */
export interface BiomeShellAction extends BiomeActionBase {
    kind: 'shell';
    /** One line, run by the user's shell. */
    command: string;
    /** Used instead of `command` on Windows. */
    windowsCommand?: string;
    /** Run with the JDK of the WPILib install that matches the project. */
    useWpilibJdk?: boolean;
}

/** Starts the Godot found on this machine: `run` plays the game, `editor` opens the project in the Godot editor. */
export interface BiomeGodotAction extends BiomeActionBase {
    kind: 'godot';
    godot: 'run' | 'editor';
}

/**
 * `kind` is not written in a manifest: `parseBiomeManifest` works it out from whether the action has `command` or
 * `godot`. An action must have exactly one of the two.
 */
export type BiomeAction = BiomeShellAction | BiomeGodotAction;

/** A biome read from disk: its manifest and the text of its agent prompt file. */
export interface LoadedBiome {
    manifest: BiomeManifest;
    /** Contents of the file named by `manifest.agent.prompt`. */
    prompt: string;
    /** Absolute path of the biome's folder. */
    dir: string;
}

/** What a project's own `.locker/locker-biome.json` may set. */
export interface ProjectBiomeOverride {
    /** Id of the biome to use for this project, whatever auto-detection finds. */
    biome?: string;
    /** Text added after the biome's agent prompt for this project. */
    promptAppend?: string;
}

/** Name of the manifest inside each biome's folder. Never `biome.json`: that name belongs to the JavaScript tool Biome. */
export const BIOME_MANIFEST_FILE = 'manifest.json';

/** Where a project keeps its `ProjectBiomeOverride`, relative to the folder the user opened. */
export const PROJECT_OVERRIDE_PATH = '.locker/locker-biome.json';

/** The biome for any kind of project. Always listed first. */
export const GENERAL_BIOME_ID = 'general';

export const DEFAULT_BIOME_ICON = 'codicon-globe';
export const DEFAULT_AGENT_PROMPT_FILE = 'agent.md';

/** Lengths of text are counted in characters, where an emoji counts as one. */
export const BIOME_LIMITS = {
    /** For biome ids and action ids. */
    idMaxLength: 32,
    nameMaxLength: 40,
    taglineMaxLength: 140,
    iconMaxLength: 64,
    themeIdMaxLength: 48,
    maxDetectPatterns: 16,
    detectPatternMaxLength: 120,
    maxExtensions: 32,
    extensionIdMaxLength: 128,
    promptFileNameMaxLength: 64,
    maxTools: 32,
    toolNameMaxLength: 64,
    maxStarterPrompts: 6,
    starterPromptMaxLength: 200,
    maxActions: 8,
    actionLabelMaxLength: 40,
    /** For `command` and `windowsCommand`. */
    commandMaxLength: 300,
    confirmMaxLength: 300,
    promptAppendMaxLength: 4000,
    /** Cap for a `manifest.json` or `locker-biome.json` file, counted in UTF-16 units (64 KB of plain ASCII). */
    maxFileLength: 64 * 1024,
    /** Cap for an agent prompt file, in bytes. */
    maxPromptBytes: 64 * 1024
} as const;
