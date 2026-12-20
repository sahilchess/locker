// SPDX-License-Identifier: MIT

import '../../src/browser/style/index.css';

import { CommandContribution, CommandService, PreferenceContribution } from '@theia/core';
import { FrontendApplicationContribution, RemoteConnectionProvider, ServiceConnectionProvider } from '@theia/core/lib/browser';
import { ContainerModule } from '@theia/core/shared/inversify';
import { ToolbarFactory } from '@theia/toolbar/lib/browser/toolbar-interfaces';
import { LockerChatStarters, LockerSidebarLink, LockerStartSection } from 'locker-core-ext/lib/browser';
import { LOCKER_BIOME_SERVICE_PATH, LockerBiomeService } from '../common/biome-protocol.js';
import { LockerBiomeActions } from './locker-biome-actions.js';
import { LockerBiomeAgent } from './locker-biome-agent.js';
import { LockerBiomeBar, LockerBiomeBarServices } from './locker-biome-bar.js';
import { LockerBiomePreferenceSchema } from './locker-biome-preferences.js';
import { LockerBiomeTheme } from './locker-biome-theme.js';
import { LockerBiomeStartSection } from './locker-biome-start-section.js';
import { LockerBiomeTools } from './locker-biome-tools.js';
import { LockerBiomesContribution, LockerBiomesSidebarLink } from './locker-biomes-contribution.js';
import { LockerBiomes } from './locker-biomes.js';
import { LockerGodotExtensionSetup } from './locker-godot-extension.js';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    bind(LockerBiomeService).toDynamicValue(ctx =>
        ctx.container.get<ServiceConnectionProvider>(RemoteConnectionProvider).createProxy<LockerBiomeService>(LOCKER_BIOME_SERVICE_PATH)
    ).inSingletonScope();
    bind(PreferenceContribution).toConstantValue({ schema: LockerBiomePreferenceSchema });

    // Which biome the window is in.
    bind(LockerBiomes).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerBiomes);

    // What the biome gives the agent: its part of the prompt, its tools, its example requests.
    bind(LockerBiomeTools).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerBiomeTools);
    bind(LockerBiomeAgent).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerBiomeAgent);
    bind(LockerChatStarters).toService(LockerBiomeAgent);

    // What the biome gives the user: the bar with its buttons, the picker, the cards on the start screen.
    bind(LockerBiomeActions).toSelf().inSingletonScope();
    bind(LockerBiomesContribution).toSelf().inSingletonScope();
    bind(CommandContribution).toService(LockerBiomesContribution);
    bind(FrontendApplicationContribution).toService(LockerBiomesContribution);
    bind(LockerSidebarLink).to(LockerBiomesSidebarLink).inSingletonScope();
    bind(LockerStartSection).to(LockerBiomeStartSection).inSingletonScope();

    // The biome's theme.
    bind(LockerBiomeTheme).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerBiomeTheme);

    // Helping the bundled Godot extension find Godot.
    bind(LockerGodotExtensionSetup).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerGodotExtensionSetup);

    // The biome bar takes the place of the framework's toolbar at the top of the window.
    bind(LockerBiomeBarServices).toDynamicValue(ctx => (): LockerBiomeBarServices => ({
        biomes: ctx.container.get(LockerBiomes),
        actions: ctx.container.get(LockerBiomeActions),
        commands: ctx.container.get(CommandService)
    })).inSingletonScope();
    bind(LockerBiomeBar).toSelf().inSingletonScope();
    if (isBound(ToolbarFactory)) {
        rebind(ToolbarFactory).toFactory(ctx => () => ctx.container.get(LockerBiomeBar));
    } else {
        console.warn('Locker: the toolbar is not part of this application, so there is no biome bar.');
    }
});
