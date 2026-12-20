// SPDX-License-Identifier: MIT

import { PreferenceScope, PreferenceService } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LockerBiomeService } from '../common/biome-protocol.js';
import { LockerBiomes } from './locker-biomes.js';

const GODOT_BIOME_ID = 'godot';
/** The setting of the bundled Godot language extension that says where Godot 4 is. */
const EXTENSION_GODOT_PATH = 'godotTools.editorPath.godot4';

/**
 * Tells the bundled Godot language extension where Godot is, once, when a Godot project is open and the user has
 * not said so themselves. The extension looks for a program called `godot`, which a Godot installed as a Flatpak
 * or unpacked into a folder is not, and then complains in every Godot project.
 */
@injectable()
export class LockerGodotExtensionSetup implements FrontendApplicationContribution {

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(LockerBiomeService)
    protected readonly service: LockerBiomeService;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    protected done = false;

    onStart(): void {
        this.biomes.onDidChange(() => this.setUp());
        this.biomes.ready.then(() => this.setUp());
    }

    protected async setUp(): Promise<void> {
        const options = this.biomes.callOptions();
        // As soon as the folder looks like a Godot project, not only in the biome: the extension starts by itself.
        const isGodotProject = this.biomes.current.manifest.id === GODOT_BIOME_ID || this.biomes.detectedIds.includes(GODOT_BIOME_ID);
        if (this.done || !options || !isGodotProject) {
            return;
        }
        this.done = true;
        try {
            await this.preferences.ready;
            const setting = this.preferences.inspect<string>(EXTENSION_GODOT_PATH);
            // No such setting: the extension is not installed. A value of the user's own: theirs to keep.
            if (!setting || setting.globalValue !== undefined || setting.workspaceValue !== undefined || setting.workspaceFolderValue !== undefined) {
                return;
            }
            const program = await this.service.godotProgram(options);
            if (program) {
                await this.preferences.set(EXTENSION_GODOT_PATH, program, PreferenceScope.User);
            }
        } catch (error) {
            console.warn('Locker: the Godot extension could not be told where Godot is.', error);
        }
    }
}
