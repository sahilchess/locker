// SPDX-License-Identifier: MIT

/**
 * A tool a biome gives to the AI agent. Plain data + one async function, with no
 * dependency on Theia, so tools can be unit tested on their own.
 */
export interface BiomeToolParameter {
    type: 'string' | 'number' | 'boolean' | 'integer';
    description?: string;
    enum?: string[];
}

export interface BiomeToolContext {
    /** Absolute path of the folder the user opened. */
    workspaceRoot: string;
    signal?: AbortSignal;
    /**
     * The environment for every process the tool starts (a build, the game, the engine). The IDE passes one
     * without the user's AI provider keys, so that a build script or a game cannot print a key into the chat.
     * A tool must not fall back to `process.env` for a child process when this is set. Default: `process.env`.
     */
    env?: NodeJS.ProcessEnv;
}

export interface BiomeTool {
    /** Letters, digits and underscores only (safe for every model provider), e.g. `frc_project_info`. */
    name: string;
    /** What the tool does and when to call it. The model reads this. */
    description: string;
    parameters: {
        type: 'object';
        properties: Record<string, BiomeToolParameter>;
        required?: string[];
    };
    /** `false` means the tool changes something or runs code, so the user must approve each call. */
    readOnly: boolean;
    /** Returns the text the model sees. Never throws for expected failures: return a clear error message instead. */
    handler(args: Record<string, unknown>, ctx: BiomeToolContext): Promise<string>;
}
