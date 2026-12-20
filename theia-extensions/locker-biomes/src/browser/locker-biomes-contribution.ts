// SPDX-License-Identifier: MIT

import { CommandContribution, CommandRegistry, MessageService, QuickInputService, QuickPickItem } from '@theia/core';
import { codicon, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LockerSidebarLink } from 'locker-core-ext/lib/browser';
import { LockerBiomeActions } from './locker-biome-actions.js';
import { LockerBiomeCommands } from './locker-biome-commands.js';
import { LockerBiomes } from './locker-biomes.js';

interface BiomePickItem extends QuickPickItem {
    biomeId: string;
}

interface ActionPickItem extends QuickPickItem {
    actionId: string;
}

/**
 * The commands for switching biomes and running a biome's actions. The offer to enter a biome when the folder
 * looks like one of its projects is part of the biome bar.
 */
@injectable()
export class LockerBiomesContribution implements CommandContribution, FrontendApplicationContribution {

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(LockerBiomeActions)
    protected readonly actions: LockerBiomeActions;

    @inject(QuickInputService)
    protected readonly quickInput: QuickInputService;

    @inject(MessageService)
    protected readonly messages: MessageService;

    onStart(): void {
        this.biomes.ready.then(() => {
            if (this.biomes.problems.length > 0) {
                this.messages.warn(`Locker biomes: ${this.biomes.problems.join(' ')}`);
            }
        });
    }

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(LockerBiomeCommands.PICK, { execute: () => this.pickBiome() });
        commands.registerCommand(LockerBiomeCommands.RUN_ACTION, {
            execute: (actionId?: unknown) => typeof actionId === 'string' ? this.actions.run(actionId) : this.pickAction()
        });
    }

    protected async pickBiome(): Promise<void> {
        await this.biomes.ready;
        const current = this.biomes.current.manifest.id;
        const detected = this.biomes.detectedIds;
        const items: BiomePickItem[] = this.biomes.all.map(({ manifest }) => {
            const notes = [manifest.id === current ? 'current' : '', detected.includes(manifest.id) ? 'matches this folder' : ''].filter(Boolean);
            return {
                biomeId: manifest.id,
                label: manifest.name,
                description: notes.join(' · '),
                detail: manifest.tagline,
                iconClasses: ['codicon', manifest.icon]
            };
        });
        const picked = await this.quickInput.showQuickPick(items, {
            title: 'Switch biome',
            placeholder: this.biomes.workspaceRoot
                ? 'A biome gives the agent the knowledge, tools and buttons for one kind of project'
                : 'No folder is open: the biome you pick applies to this window until you open one'
        });
        if (picked && picked.biomeId !== current) {
            await this.biomes.enter(picked.biomeId);
        }
    }

    protected async pickAction(): Promise<void> {
        await this.biomes.ready;
        const { manifest } = this.biomes.current;
        if (manifest.actions.length === 0) {
            this.messages.info(`The ${manifest.name} biome has no actions.`);
            return;
        }
        const items: ActionPickItem[] = manifest.actions.map(action => ({
            actionId: action.id,
            label: action.label,
            description: action.kind === 'shell' ? action.command : undefined,
            iconClasses: action.icon ? ['codicon', action.icon] : undefined
        }));
        const picked = await this.quickInput.showQuickPick(items, { title: `${manifest.name} actions` });
        if (picked) {
            await this.actions.run(picked.actionId);
        }
    }
}

/** Sits between "Themes" (30) and "AI settings" (80) in the sidebar. */
@injectable()
export class LockerBiomesSidebarLink implements LockerSidebarLink {
    readonly id = 'locker.biomes';
    readonly label = 'Biomes';
    readonly iconClass = codicon('globe');
    readonly commandId = LockerBiomeCommands.PICK.id;
    readonly order = 40;
    readonly tooltip = 'Switch the biome: the knowledge, tools and buttons for one kind of project';
}
