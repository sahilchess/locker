// SPDX-License-Identifier: MIT

import { CommandService } from '@theia/core';
import { codicon, Message, ReactWidget } from '@theia/core/lib/browser';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { WorkspaceCommands } from '@theia/workspace/lib/browser/workspace-commands';
import { BiomeAction, BiomeManifest } from '../common/biome-manifest.js';
import { folderName, indefiniteArticle } from '../common/biome-text.js';
import { LockerBiomeActions } from './locker-biome-actions.js';
import { LockerBiomeCommands } from './locker-biome-commands.js';
import { LockerBiomes } from './locker-biomes.js';

const COMMAND_PALETTE = 'workbench.action.showCommands';

/** Show and hide the chats on the left, the terminal below and the files on the right, like the switches at the top right of other agent editors. */
const PANEL_TOGGLES = [
    { command: 'core.toggle.left.panel', icon: 'layout-sidebar-left', label: 'Show or hide the chats' },
    { command: 'core.toggle.bottom.panel', icon: 'layout-panel', label: 'Show or hide the terminal' },
    { command: 'core.toggle.right.panel', icon: 'layout-sidebar-right', label: 'Show or hide the files' }
] as const;

/** What entering a biome changes, for the tooltip of the offer. */
function offerGain(manifest: BiomeManifest): string {
    const tools = manifest.agent.tools.length;
    const buttons = manifest.actions.map(action => action.label).join(', ');
    return [
        `The agent learns how ${manifest.name} projects work`,
        tools > 0 ? ` and gets ${tools} ${manifest.name} ${tools === 1 ? 'tool' : 'tools'}` : '',
        buttons ? `. This bar gets: ${buttons}` : '',
        '. You can switch back at any time.'
    ].join('');
}

export const LockerBiomeBarServices = Symbol('LockerBiomeBarServices');

/** What the bar works with. Looked up when the bar is first shown: see `LockerBiomeBar.connect`. */
export interface LockerBiomeBarServices {
    biomes: LockerBiomes;
    actions: LockerBiomeActions;
    commands: CommandService;
}

/**
 * The bar across the top of the window: the biome the window is in (click to switch), the folder that is open,
 * and the biome's own buttons such as Build or Run game.
 */
@injectable()
export class LockerBiomeBar extends ReactWidget {

    static readonly ID = 'locker-biome-bar';

    /**
     * The window's shell creates this bar while it is itself being created, and the services below need the shell
     * (a terminal for the buttons, for one). Asking for them up front would go round in a circle, so the bar asks
     * when it is put on screen.
     */
    @inject(LockerBiomeBarServices)
    protected readonly lookUpServices: () => LockerBiomeBarServices;

    protected services: LockerBiomeBarServices | undefined;

    /** Actions that were just started, shown as busy for a moment so a double click does not start two. */
    protected readonly busy = new Set<string>();

    @postConstruct()
    protected init(): void {
        this.id = LockerBiomeBar.ID;
        this.addClass('locker-biome-bar');
        this.node.setAttribute('role', 'toolbar');
        this.node.setAttribute('aria-label', 'Biome');
    }

    protected override onAfterAttach(msg: Message): void {
        super.onAfterAttach(msg);
        this.connect();
        this.update();
    }

    protected connect(): void {
        if (!this.services) {
            this.services = this.lookUpServices();
            this.toDispose.push(this.services.biomes.onDidChange(() => this.update()));
        }
    }

    protected readonly pick = (): void => {
        this.services?.commands.executeCommand(LockerBiomeCommands.PICK.id);
    };

    protected readonly openFolder = (): void => {
        this.services?.commands.executeCommand(WorkspaceCommands.OPEN_FOLDER.id);
    };

    protected readonly showCommands = (): void => {
        this.services?.commands.executeCommand(COMMAND_PALETTE);
    };

    protected async runAction(action: BiomeAction): Promise<void> {
        if (this.busy.has(action.id)) {
            return;
        }
        this.busy.add(action.id);
        this.update();
        try {
            await this.services?.actions.run(action.id);
        } finally {
            this.busy.delete(action.id);
            this.update();
        }
    }

    protected render(): React.ReactNode {
        if (!this.services) {
            return <div className='locker-biome-bar-row' />;
        }
        const { biomes } = this.services;
        const { manifest } = biomes.current;
        const root = biomes.workspaceRoot;
        const offer = biomes.suggested;
        return <div className='locker-biome-bar-row' style={{ '--locker-biome-color': manifest.color } as React.CSSProperties}>
            <button type='button' className='locker-biome-switch' onClick={this.pick}
                title={`${manifest.name} biome: ${manifest.tagline || 'click to switch'}\nClick to switch biomes.`} aria-haspopup='listbox'>
                <span className={`locker-biome-icon codicon ${manifest.icon}`} />
                <span className='locker-biome-name'>{manifest.name}</span>
                <span className={codicon('chevron-down')} />
            </button>
            {root
                ? <span className='locker-biome-folder' title={root}>{folderName(root)}</span>
                : <button type='button' className='locker-biome-link' onClick={this.openFolder}>Open a folder…</button>}
            {offer && <span className='locker-biome-offer' role='status'>
                <span className={`codicon ${offer.manifest.icon}`} />
                <span className='locker-biome-offer-text'>This looks like {indefiniteArticle(offer.manifest.name)} {offer.manifest.name} project.</span>
                <button type='button' className='locker-biome-link' title={offerGain(offer.manifest)} onClick={() => biomes.enter(offer.manifest.id)}>
                    Enter the {offer.manifest.name} biome
                </button>
                <button type='button' className='locker-biome-icon-button' title='Not now' aria-label='Not now' onClick={() => biomes.decline(offer.manifest.id)}>
                    <span className={codicon('close')} />
                </button>
            </span>}
            <span className='locker-biome-actions'>
                {root && manifest.actions.map(action => <button key={action.id} type='button' className='locker-biome-action' disabled={this.busy.has(action.id)}
                    title={action.kind === 'shell' ? `Runs "${action.command}" in a terminal` : action.label} onClick={() => this.runAction(action)}>
                    <span className={`codicon ${action.icon ?? 'codicon-play'}`} />
                    <span>{action.label}</span>
                </button>)}
            </span>
            <span className='locker-biome-bar-space' />
            <button type='button' className='locker-biome-icon-button' title='Command Palette' aria-label='Command Palette' onClick={this.showCommands}>
                <span className={codicon('search')} />
            </button>
            <span className='locker-biome-panel-toggles'>
                {PANEL_TOGGLES.map(toggle => <button key={toggle.command} type='button' className='locker-biome-icon-button' title={toggle.label} aria-label={toggle.label}
                    onClick={() => this.services?.commands.executeCommand(toggle.command)}>
                    <span className={codicon(toggle.icon)} />
                </button>)}
            </span>
        </div>;
    }
}
