// SPDX-License-Identifier: MIT

import { Command, CommandRegistry, MenuModelRegistry } from '@theia/core';
import { AbstractViewContribution, codicon, CommonMenus } from '@theia/core/lib/browser';
import { injectable } from '@theia/core/shared/inversify';
import { LockerSidebarLink } from 'locker-core-ext/lib/browser';
import { LOCKER_CATEGORY } from 'locker-core-ext/lib/common';
import { LockerThemesWidget } from './locker-themes-widget.js';

export const LOCKER_OPEN_THEMES: Command = {
    id: 'locker.themes.open',
    category: LOCKER_CATEGORY,
    label: 'Themes',
    iconClass: codicon('symbol-color')
};

/** Opens the Themes page: from the command palette, from File > Settings and from the sidebar link below. */
@injectable()
export class LockerThemesContribution extends AbstractViewContribution<LockerThemesWidget> {

    constructor() {
        super({
            widgetId: LockerThemesWidget.ID,
            widgetName: LockerThemesWidget.LABEL,
            defaultWidgetOptions: { area: 'main' }
        });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(LOCKER_OPEN_THEMES, {
            execute: () => this.openView({ activate: true, reveal: true })
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.FILE_SETTINGS_SUBMENU_OPEN, {
            commandId: LOCKER_OPEN_THEMES.id,
            label: LOCKER_OPEN_THEMES.label,
            order: 'a20'
        });
    }
}

/** Sits between "Providers & keys" (20) and "AI settings" (80) in the sidebar. */
@injectable()
export class LockerThemesSidebarLink implements LockerSidebarLink {
    readonly id = 'locker.themes';
    readonly label = LockerThemesWidget.LABEL;
    readonly iconClass = codicon('symbol-color');
    readonly commandId = LOCKER_OPEN_THEMES.id;
    readonly order = 30;
    readonly tooltip = 'Pick a theme or make your own';
}
