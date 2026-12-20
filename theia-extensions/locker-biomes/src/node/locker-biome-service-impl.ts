// SPDX-License-Identifier: MIT

import * as os from 'node:os';
import * as path from 'node:path';
import { CancellationToken } from '@theia/core';
import { injectable } from '@theia/core/shared/inversify';
import { environmentWithoutProviderKeys } from 'locker-core-ext/lib/common';
import { BiomeActionPlan, BiomeCatalog, BiomeToolCallOptions, LockerBiomeService, WorkspaceBiomes } from '../common/biome-protocol.js';
import { BiomeBackend } from './biome-backend.js';

/**
 * The biome service the window talks to. One for the whole backend, so that what the tools keep in memory
 * (the index of WPILib's sources, Godot's class reference) is built once.
 */
@injectable()
export class LockerBiomeServiceImpl implements LockerBiomeService {

    protected readonly backend = new BiomeBackend({
        scrubEnvironment: environmentWithoutProviderKeys,
        // Next to the user's other Locker files: `~/.locker/bin`.
        launcherDir: path.join(process.env.THEIA_CONFIG_DIR || path.join(os.homedir(), '.locker'), 'bin')
    });

    getCatalog(): Promise<BiomeCatalog> {
        return this.backend.getCatalog();
    }

    inspectWorkspace(workspaceRoot: string): Promise<WorkspaceBiomes> {
        return this.backend.inspectWorkspace(workspaceRoot);
    }

    async callTool(name: string, args: Record<string, unknown>, options: BiomeToolCallOptions, token?: unknown): Promise<string> {
        // Stopping the chat request cancels the call, which has to stop the build or the game the tool started.
        const controller = new AbortController();
        const cancellation = CancellationToken.is(token) ? token : undefined;
        if (cancellation?.isCancellationRequested) {
            controller.abort();
        }
        const listener = cancellation?.onCancellationRequested(() => controller.abort());
        try {
            return await this.backend.callTool(name, args, options, controller.signal);
        } finally {
            listener?.dispose();
        }
    }

    planAction(biomeId: string, actionId: string, options: BiomeToolCallOptions): Promise<BiomeActionPlan> {
        return this.backend.planAction(biomeId, actionId, options);
    }

    godotProgram(options: BiomeToolCallOptions): Promise<string | undefined> {
        return this.backend.godotProgram(options);
    }
}
