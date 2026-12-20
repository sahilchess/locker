// SPDX-License-Identifier: MIT

import { ToolInvocationRegistry, ToolRequest } from '@theia/ai-core';
import { Disposable, DisposableCollection } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LockerToolLabels } from 'locker-core-ext/lib/browser';
import { ToolLabelSpec, ToolOutcome } from 'locker-core-ext/lib/common';
import { BiomeToolInfo, LockerBiomeService } from '../common/biome-protocol.js';
import { LockerBiomes } from './locker-biomes.js';

export const BIOME_TOOL_PROVIDER_NAME = 'Locker biomes';

const NO_FOLDER = 'Error: no project folder is open, so this tool has nothing to look at. Ask the user to open their project folder.';

/** "BUILD SUCCESSFUL in 12s" and its relatives are the first line of what the build tool returns. */
function buildOutcome(result: string): ToolOutcome | undefined {
    const headline = result.split('\n', 1)[0];
    if (headline.startsWith('BUILD SUCCESSFUL')) {
        return { text: 'build passed', ok: true };
    }
    if (headline.startsWith('BUILD FAILED')) {
        return { text: 'build failed', ok: false };
    }
    if (headline.startsWith('BUILD TIMED OUT')) {
        return { text: 'timed out', ok: false };
    }
    if (headline.startsWith('BUILD CANCELLED')) {
        return { text: 'stopped', ok: false };
    }
    return headline.startsWith('BUILD NOT RUN') || headline.startsWith('No FRC robot project') ? { text: 'not run', ok: false } : undefined;
}

function count(result: string, name: string): number {
    const match = new RegExp(`${name}: (\\d+)`).exec(result);
    return match ? Number(match[1]) : 0;
}

function plural(amount: number, word: string): string {
    return `${amount} ${word}${amount === 1 ? '' : 's'}`;
}

/** The run tool's report says whether the game printed problems, and how many. */
function runOutcome(result: string): ToolOutcome | undefined {
    if (result.includes('The engine CRASHED')) {
        return { text: 'crashed', ok: false };
    }
    if (result.includes('No errors or warnings were printed.')) {
        return { text: 'no errors', ok: true };
    }
    const errors = count(result, 'Errors');
    const warnings = count(result, 'Warnings');
    if (errors > 0 || warnings > 0) {
        const parts = [errors > 0 ? plural(errors, 'error') : '', warnings > 0 ? plural(warnings, 'warning') : ''].filter(Boolean);
        return { text: parts.join(', '), ok: errors === 0 };
    }
    return /^(Nothing was run|Error:|No Godot project|Godot was not found)/.test(result) ? { text: 'not run', ok: false } : undefined;
}

/** How each biome tool reads in the chat's activity timeline. */
const LABELS: Readonly<Record<string, ToolLabelSpec>> = {
    frc_project_info: { done: 'Checked the robot project', doing: 'Checking the robot project', icon: 'circuit-board' },
    frc_wpilib_api: { done: 'Looked up', doing: 'Looking up', icon: 'book', targetArgument: 'query', fallbackTarget: 'the WPILib API' },
    frc_gradle_build: { done: 'Built the robot code', doing: 'Building the robot code', icon: 'tools', outcome: buildOutcome },
    godot_project_info: { done: 'Checked the Godot project', doing: 'Checking the Godot project', icon: 'game' },
    godot_api: { done: 'Looked up', doing: 'Looking up', icon: 'book', targetArgument: 'query', fallbackTarget: 'the Godot API' },
    godot_scene_tree: { done: 'Read the scene', doing: 'Reading the scene', icon: 'list-tree', targetArgument: 'path', targetKind: 'path' },
    godot_run_game: { done: 'Ran the game', doing: 'Running the game', icon: 'play', outcome: runOutcome }
};

export function biomeToolLabel(name: string): ToolLabelSpec {
    return LABELS[name] ?? { done: 'Used', doing: 'Using', icon: 'tools', fallbackTarget: name.replace(/_/g, ' ') };
}

/**
 * Gives the agent's tool registry the tools of the biomes. The code of a tool runs in the backend; what is
 * registered here passes the call on. A tool is only handed to the model when the prompt of the biome the user
 * is in names it.
 */
@injectable()
export class LockerBiomeTools implements FrontendApplicationContribution {

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(LockerBiomeService)
    protected readonly service: LockerBiomeService;

    @inject(ToolInvocationRegistry)
    protected readonly registry: ToolInvocationRegistry;

    @inject(LockerToolLabels)
    protected readonly labels: LockerToolLabels;

    protected readonly registered = new DisposableCollection();
    protected registeredNames = '';

    onStart(): void {
        this.biomes.onDidChange(() => this.sync());
        this.sync();
    }

    protected sync(): void {
        const tools = this.biomes.tools;
        const names = tools.map(tool => tool.name).join(',');
        if (names === this.registeredNames) {
            return;
        }
        this.registered.dispose();
        this.registeredNames = names;
        for (const tool of tools) {
            this.registry.registerTool(this.toRequest(tool));
            this.registered.push(Disposable.create(() => this.registry.unregisterTool(tool.name)));
            this.registered.push(this.labels.register(tool.name, biomeToolLabel(tool.name)));
        }
    }

    protected toRequest(tool: BiomeToolInfo): ToolRequest {
        return {
            id: tool.name,
            name: tool.name,
            providerName: BIOME_TOOL_PROVIDER_NAME,
            description: tool.description,
            // The same JSON schema; the framework's type also allows keys that biome tools never use.
            parameters: {
                ...tool.parameters,
                properties: Object.fromEntries(Object.entries(tool.parameters.properties).map(([name, parameter]) => [name, { ...parameter }]))
            },
            handler: async (argString, ctx) => {
                let args: Record<string, unknown> = {};
                if (argString && argString.trim()) {
                    try {
                        const parsed: unknown = JSON.parse(argString);
                        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                            args = parsed as Record<string, unknown>;
                        }
                    } catch {
                        return `Error: the arguments for ${tool.name} were not valid JSON.`;
                    }
                }
                const options = this.biomes.callOptions();
                if (!options) {
                    return NO_FOLDER;
                }
                try {
                    return await this.service.callTool(tool.name, args, options, ctx?.cancellationToken);
                } catch (error) {
                    return `Error: ${tool.name} could not be run: ${error instanceof Error ? error.message : String(error)}`;
                }
            },
            getArgumentsShortLabel: args => {
                try {
                    const query = (JSON.parse(args) as { query?: unknown; path?: unknown });
                    const label = typeof query.query === 'string' ? query.query : typeof query.path === 'string' ? query.path : undefined;
                    return label ? { label, hasMore: false } : undefined;
                } catch {
                    return undefined;
                }
            }
        };
    }
}
