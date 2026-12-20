// SPDX-License-Identifier: MIT

import { PreferenceService } from '@theia/core';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LockerThemeService } from 'locker-themes-ext/lib/browser';
import { MATCH_BIOME_PREFERENCE } from 'locker-themes-ext/lib/common';
import { GENERAL_BIOME_ID } from '../common/biome-manifest.js';
import { LockerBiomes } from './locker-biomes.js';

/** Where the theme a biome last put on screen is remembered, for every window of this user. */
const MATCHED_THEME_KEY = 'locker.biome.matchedTheme';

/**
 * Switches to a biome's theme when the biome is entered ("Match theme to biome" in the settings, on by default).
 *
 * The theme is one setting for the whole app while the biome belongs to a folder, so there is a rule for windows
 * that open already in a biome: they follow the biome only while the theme on screen is one a biome chose. A theme
 * the user picked by hand stays until they enter a biome themselves.
 */
@injectable()
export class LockerBiomeTheme implements FrontendApplicationContribution {

    @inject(LockerBiomes)
    protected readonly biomes: LockerBiomes;

    @inject(LockerThemeService)
    protected readonly themes: LockerThemeService;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    onStart(): void {
        this.biomes.onDidEnter(id => this.match(id, true));
        this.biomes.ready.then(() => this.match(this.biomes.current.manifest.id, false));
    }

    protected async match(biomeId: string, enteredNow: boolean): Promise<void> {
        try {
            const themeId = this.biomes.manifestOf(biomeId)?.defaultTheme;
            if (!themeId || !this.preferences.get<boolean>(MATCH_BIOME_PREFERENCE, true)) {
                return;
            }
            await this.themes.ready;
            if (!this.themes.getTheme(themeId)) {
                return;
            }
            const onScreen = this.themes.getCurrentId();
            if (onScreen !== themeId) {
                if (!enteredNow && onScreen !== this.matchedTheme()) {
                    return;
                }
                await this.themes.select(themeId);
            }
            this.rememberMatchedTheme(themeId);
        } catch (error) {
            console.warn('Locker: the theme of the biome could not be applied.', error);
        }
    }

    /** The theme a biome last chose. Before any biome has chosen one, that is the theme Locker starts with. */
    protected matchedTheme(): string | undefined {
        const startingTheme = this.biomes.manifestOf(GENERAL_BIOME_ID)?.defaultTheme;
        try {
            return window.localStorage.getItem(MATCHED_THEME_KEY) ?? startingTheme;
        } catch {
            return startingTheme;
        }
    }

    protected rememberMatchedTheme(themeId: string): void {
        try {
            window.localStorage.setItem(MATCHED_THEME_KEY, themeId);
        } catch {
            // Without storage the theme simply does not follow the biome in windows that open later.
        }
    }
}
