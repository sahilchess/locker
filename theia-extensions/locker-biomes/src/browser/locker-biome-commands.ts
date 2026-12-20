// SPDX-License-Identifier: MIT

import { Command } from '@theia/core';
import { LOCKER_CATEGORY } from 'locker-core-ext/lib/common';

export namespace LockerBiomeCommands {
    /** Shows the list of biomes and enters the one that is picked. */
    export const PICK: Command = { id: 'locker.biomes.pick', category: LOCKER_CATEGORY, label: 'Switch Biome…' };
    /** Runs a button of the current biome. Takes the action's id; without one it asks which. */
    export const RUN_ACTION: Command = { id: 'locker.biomes.runAction', category: LOCKER_CATEGORY, label: 'Run a Biome Action…' };
}
