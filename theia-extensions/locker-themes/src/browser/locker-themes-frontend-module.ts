// SPDX-License-Identifier: MIT

import '../../src/browser/style/index.css';

import { PreferenceContribution } from '@theia/core';
import { bindViewContribution, FrontendApplicationContribution, WidgetFactory } from '@theia/core/lib/browser';
import { ContainerModule } from '@theia/core/shared/inversify';
import { LockerSidebarLink } from 'locker-core-ext/lib/browser';
import { LockerThemePreferenceSchema } from './locker-theme-preferences.js';
import { LockerThemeService } from './locker-theme-service.js';
import { LockerThemeStartup } from './locker-theme-startup.js';
import { LockerThemesContribution, LockerThemesSidebarLink } from './locker-themes-contribution.js';
import { LockerThemesWidget } from './locker-themes-widget.js';

export default new ContainerModule(bind => {
    // --- the themes themselves ---------------------------------------------------------------------
    bind(LockerThemeService).toSelf().inSingletonScope();
    bind(PreferenceContribution).toConstantValue({ schema: LockerThemePreferenceSchema });
    bind(LockerThemeStartup).toSelf().inSingletonScope();
    bind(FrontendApplicationContribution).toService(LockerThemeStartup);

    // --- the Themes page ---------------------------------------------------------------------------
    bind(LockerThemesWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(ctx => ({
        id: LockerThemesWidget.ID,
        createWidget: () => ctx.container.get(LockerThemesWidget)
    })).inSingletonScope();
    bindViewContribution(bind, LockerThemesContribution);
    bind(LockerSidebarLink).to(LockerThemesSidebarLink).inSingletonScope();
});
