/********************************************************************************
 * Copyright (C) 2020 EclipseSource and others.
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import '../../src/browser/style/index.css';

import { WidgetFactory } from '@theia/core/lib/browser';
import { AboutDialog } from '@theia/core/lib/browser/about-dialog';
import { CommandContribution } from '@theia/core/lib/common/command';
import { MenuContribution } from '@theia/core/lib/common/menu';
import { ContainerModule } from '@theia/core/shared/inversify';
import { GettingStartedWidget } from '@theia/getting-started/lib/browser/getting-started-widget';
import { LockerAboutDialog } from './locker-about-dialog.js';
import { LockerContribution } from './locker-contribution.js';
import { LockerStartWidget } from './locker-start-widget.js';

export default new ContainerModule((bind, _unbind, isBound, rebind) => {
    // The start screen takes the place of the framework's welcome page.
    bind(LockerStartWidget).toSelf();
    bind(WidgetFactory).toDynamicValue(context => ({
        id: GettingStartedWidget.ID,
        createWidget: () => context.container.get<LockerStartWidget>(LockerStartWidget),
    })).inSingletonScope();

    if (isBound(AboutDialog)) {
        rebind(AboutDialog).to(LockerAboutDialog).inSingletonScope();
    } else {
        bind(AboutDialog).to(LockerAboutDialog).inSingletonScope();
    }

    bind(LockerContribution).toSelf().inSingletonScope();
    [CommandContribution, MenuContribution].forEach(serviceIdentifier =>
        bind(serviceIdentifier).toService(LockerContribution)
    );
});
