// SPDX-License-Identifier: MIT

import { MessageService } from '@theia/core';
import { ConfirmDialog } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { TerminalService } from '@theia/terminal/lib/browser/base/terminal-service';
import { TerminalWidget } from '@theia/terminal/lib/browser/base/terminal-widget';
import { WorkspaceTrustService } from '@theia/workspace/lib/browser/workspace-trust-service';
import { BiomeAction } from '../common/biome-manifest.js';
import { LockerBiomeService } from '../common/biome-protocol.js';
import { LockerBiomes } from './locker-biomes.js';

/**
 * Runs the buttons of the biome bar. An action is the user's own doing, so it runs in an ordinary terminal where
 * they can read the output and stop it, not through the agent.
 */
@injectable()
export class LockerBiomeActions {

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(LockerBiomeService)
    protected readonly service: LockerBiomeService;

    @inject(TerminalService)
    protected readonly terminalService: TerminalService;

    @inject(MessageService)
    protected readonly messages: MessageService;

    @inject(WorkspaceTrustService)
    protected readonly trust: WorkspaceTrustService;

    /** The terminal of each action that has run, so that running it again does not pile up terminals. */
    protected readonly terminals = new Map<string, TerminalWidget>();
    protected readonly starting = new Set<string>();

    /** The actions of the biome the window is in. */
    get actions(): readonly BiomeAction[] {
        return this.biomes.current.manifest.actions;
    }

    async run(actionId: string): Promise<void> {
        const { manifest } = this.biomes.current;
        const action = manifest.actions.find(candidate => candidate.id === actionId);
        if (!action) {
            return;
        }
        const options = this.biomes.callOptions();
        if (!options) {
            this.messages.info(`Open your project folder to use "${action.label}".`);
            return;
        }
        // A biome button runs the project's own build scripts or the project itself.
        if (!await this.trust.getWorkspaceTrust().catch(() => false)) {
            this.messages.warn(`"${action.label}" runs code from this folder, and you have not said that you trust the folder. ` +
                'Use "Manage Workspace Trust" from the command palette if you do.');
            return;
        }
        const key = `${manifest.id}/${action.id}`;
        if (this.starting.has(key)) {
            return;
        }
        this.starting.add(key);
        try {
            if (action.confirm) {
                const confirmed = await new ConfirmDialog({ title: action.label, msg: action.confirm, ok: action.label, cancel: 'Cancel' }).open();
                if (!confirmed) {
                    return;
                }
            }
            const plan = await this.service.planAction(manifest.id, action.id, options);
            if (!plan.ok) {
                this.messages.warn(plan.message);
                return;
            }
            // Running an action again starts over: whatever the last run left going is stopped with its terminal.
            this.terminals.get(key)?.dispose();
            const terminal = await this.terminalService.newTerminal({
                title: `${manifest.name}: ${action.label}`,
                useServerTitle: false,
                cwd: plan.cwd,
                env: plan.env,
                iconClass: action.icon ? `codicon ${action.icon}` : undefined
            });
            this.terminals.set(key, terminal);
            terminal.onDidDispose(() => {
                if (this.terminals.get(key) === terminal) {
                    this.terminals.delete(key);
                }
            });
            if (plan.note) {
                terminal.writeLine(`\x1b[2m${plan.note}\x1b[0m`);
            }
            const shellIsUp = firstOutput(terminal, 2000);
            await terminal.start();
            await this.terminalService.open(terminal, { mode: 'reveal' });
            // Typing before the shell has drawn its prompt would show the command twice.
            await shellIsUp;
            terminal.sendText(`${plan.command}\n`);
        } catch (error) {
            this.messages.error(`"${action.label}" could not be started: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            this.starting.delete(key);
        }
    }
}

/** Resolves when the terminal first prints something, or after `timeoutMs` when it stays quiet. */
function firstOutput(terminal: TerminalWidget, timeoutMs: number): Promise<void> {
    return new Promise(resolve => {
        const done = (): void => {
            clearTimeout(timer);
            listener.dispose();
            resolve();
        };
        const listener = terminal.onOutput(done);
        const timer = setTimeout(done, timeoutMs);
    });
}
