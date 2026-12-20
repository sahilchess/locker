// SPDX-License-Identifier: MIT

import { PreferenceSchema } from '@theia/core';

export const GODOT_PATH_PREFERENCE = 'locker.godot.path';
export const OFFER_DETECTED_BIOME_PREFERENCE = 'locker.biomes.offerDetected';

export const LockerBiomePreferenceSchema: PreferenceSchema = {
    properties: {
        [OFFER_DETECTED_BIOME_PREFERENCE]: {
            type: 'boolean',
            default: true,
            description: 'Offer to enter a biome when the folder you open looks like one of its projects, for example a robot project or a Godot game. ' +
                'You can always switch biomes yourself from the bar at the top.'
        },
        [GODOT_PATH_PREFERENCE]: {
            type: 'string',
            default: '',
            description: 'Godot: the full path of the Godot 4 program on this computer. Leave it empty and Locker looks for "godot" on your PATH, ' +
                'the Godot Flatpak and the usual install folders. Only your own setting counts; a setting inside a project is ignored.'
        }
    }
};
