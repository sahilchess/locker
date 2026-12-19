/********************************************************************************
 * Copyright (C) 2020 EclipseSource and others.
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { CommonMenus } from '@theia/core/lib/browser/common-frontend-contribution';
import { WindowService } from '@theia/core/lib/browser/window/window-service';
import { Command, CommandContribution, CommandRegistry } from '@theia/core/lib/common/command';
import { MenuContribution, MenuModelRegistry, MenuPath } from '@theia/core/lib/common/menu';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LOCKER_CATEGORY, LOCKER_DOCS_URL, LOCKER_ISSUES_URL } from 'locker-core-ext/lib/common';

export namespace LockerMenus {
    export const LOCKER_HELP: MenuPath = [...CommonMenus.HELP, 'locker'];
}

export namespace LockerCommands {
    export const REPORT_ISSUE: Command = {
        id: 'locker.report-issue',
        category: LOCKER_CATEGORY,
        label: 'Report an Issue'
    };
    export const DOCUMENTATION: Command = {
        id: 'locker.documentation',
        category: LOCKER_CATEGORY,
        label: 'Documentation'
    };
}

@injectable()
export class LockerContribution implements CommandContribution, MenuContribution {

    @inject(WindowService)
    protected readonly windowService: WindowService;

    registerCommands(commands: CommandRegistry): void {
        commands.registerCommand(LockerCommands.REPORT_ISSUE, {
            execute: () => this.windowService.openNewWindow(LOCKER_ISSUES_URL, { external: true })
        });
        commands.registerCommand(LockerCommands.DOCUMENTATION, {
            execute: () => this.windowService.openNewWindow(LOCKER_DOCS_URL, { external: true })
        });
    }

    registerMenus(menus: MenuModelRegistry): void {
        menus.registerMenuAction(LockerMenus.LOCKER_HELP, {
            commandId: LockerCommands.DOCUMENTATION.id,
            label: LockerCommands.DOCUMENTATION.label,
            order: '1'
        });
        menus.registerMenuAction(LockerMenus.LOCKER_HELP, {
            commandId: LockerCommands.REPORT_ISSUE.id,
            label: LockerCommands.REPORT_ISSUE.label,
            order: '2'
        });
    }
}
