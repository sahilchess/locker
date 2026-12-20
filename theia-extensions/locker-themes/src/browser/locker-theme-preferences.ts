// SPDX-License-Identifier: MIT

import { PreferenceSchema, PreferenceScope } from '@theia/core';
import { CUSTOM_THEMES_PREFERENCE, MATCH_BIOME_PREFERENCE } from '../common/index.js';

/**
 * The settings of the theme feature. Which theme is selected is not one of them: that is the workbench's own
 * `workbench.colorTheme`, see `LockerThemeService`.
 */
export const LockerThemePreferenceSchema: PreferenceSchema = {
    properties: {
        [CUSTOM_THEMES_PREFERENCE]: {
            type: 'array',
            items: { type: 'object' },
            default: [],
            // User settings only: a folder somebody sends you must not be able to add themes.
            scope: PreferenceScope.User,
            description: 'Your own themes, in the same format as a .lockertheme.json file. Easier to make and change on the Themes page.'
        },
        [MATCH_BIOME_PREFERENCE]: {
            type: 'boolean',
            default: true,
            description: 'When you switch to another biome, also switch to the theme of that biome.'
        }
    }
};
