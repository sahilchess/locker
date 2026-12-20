// SPDX-License-Identifier: MIT

import { CommandService, Event } from '@theia/core';
import { inject, injectable } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { WorkspaceCommands } from '@theia/workspace/lib/browser/workspace-commands';
import { LockerStartSection } from 'locker-core-ext/lib/browser';
import { BiomeInfo } from '../common/biome-protocol.js';
import { LockerBiomes } from './locker-biomes.js';

/**
 * The biomes on the start screen, as cards. With a folder open a card switches the biome; without one it opens
 * the folder picker and the folder that is chosen starts in that biome.
 */
@injectable()
export class LockerBiomeStartSection implements LockerStartSection {

    readonly id = 'locker.biomes';
    readonly order = 20;

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(CommandService)
    protected readonly commands: CommandService;

    get onDidChange(): Event<void> {
        return this.biomes.onDidChange;
    }

    protected choose(biome: BiomeInfo): void {
        if (this.biomes.workspaceRoot) {
            this.biomes.enter(biome.manifest.id);
        } else {
            this.biomes.setPendingChoice(biome.manifest.id);
            this.commands.executeCommand(WorkspaceCommands.OPEN_FOLDER.id);
        }
    }

    render(): React.ReactNode {
        const open = !!this.biomes.workspaceRoot;
        const current = this.biomes.current.manifest.id;
        const detected = this.biomes.detectedIds;
        return <section className='locker-start-biomes'>
            <h2>Biomes</h2>
            <p className='locker-start-biomes-hint'>
                {open
                    ? 'A biome gives the agent the knowledge, tools and buttons for one kind of project. Pick the one that fits this folder.'
                    : 'A biome gives the agent the knowledge, tools and buttons for one kind of project. Pick one to open a folder in it.'}
            </p>
            <div className='locker-start-biome-cards'>
                {this.biomes.all.map(biome => {
                    const { id, name, tagline, icon, color } = biome.manifest;
                    const selected = open && id === current;
                    return <button key={id} type='button' className={`locker-start-biome${selected ? ' locker-start-biome-current' : ''}`}
                        style={{ '--locker-biome-color': color } as React.CSSProperties} aria-pressed={selected} onClick={() => this.choose(biome)}>
                        <span className={`locker-start-biome-icon codicon ${icon}`} />
                        <span className='locker-start-biome-text'>
                            <span className='locker-start-biome-name'>
                                {name}
                                {selected && <span className='locker-start-biome-tag'>current</span>}
                                {open && !selected && detected.includes(id) && <span className='locker-start-biome-tag'>matches this folder</span>}
                            </span>
                            <span className='locker-start-biome-tagline'>{tagline}</span>
                        </span>
                    </button>;
                })}
            </div>
        </section>;
    }
}
