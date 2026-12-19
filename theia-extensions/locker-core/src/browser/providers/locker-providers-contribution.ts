/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { Command, CommandRegistry, MenuModelRegistry, PreferenceSchema } from '@theia/core';
import { AbstractViewContribution, codicon, CommonMenus, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LOCKER_CATEGORY } from '../../common/locker.js';
import { OPENROUTER_MODELS_PREFERENCE } from '../../common/provider-protocol.js';
import { LockerSidebarLink } from '../layout/locker-sidebar-link.js';
import { LockerProviders } from './locker-providers.js';
import { LockerProvidersWidget } from './locker-providers-widget.js';

export const LOCKER_OPEN_PROVIDERS: Command = {
    id: 'locker.providers.open',
    category: LOCKER_CATEGORY,
    label: 'Providers & Keys',
    iconClass: codicon('key')
};

export const LockerProviderPreferenceSchema: PreferenceSchema = {
    properties: {
        [OPENROUTER_MODELS_PREFERENCE]: {
            type: 'array',
            items: { type: 'string' },
            default: [],
            description: 'OpenRouter models offered in the model picker, by their OpenRouter id (for example "anthropic/claude-sonnet-5.5"). ' +
                'Easier to choose under Providers & Keys.'
        }
    }
};

@injectable()
export class LockerProvidersContribution extends AbstractViewContribution<LockerProvidersWidget> implements FrontendApplicationContribution {

    @inject(LockerProviders)
    protected readonly providers: LockerProviders;

    constructor() {
        super({
            widgetId: LockerProvidersWidget.ID,
            widgetName: LockerProvidersWidget.LABEL,
            defaultWidgetOptions: { area: 'main' }
        });
    }

    onStart(): void {
        // Not awaited: a slow keychain or no network must never hold up the window.
        this.providers.start();
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(LOCKER_OPEN_PROVIDERS, {
            execute: () => this.openView({ activate: true, reveal: true })
        });
    }

    override registerMenus(menus: MenuModelRegistry): void {
        super.registerMenus(menus);
        menus.registerMenuAction(CommonMenus.FILE_SETTINGS_SUBMENU_OPEN, {
            commandId: LOCKER_OPEN_PROVIDERS.id,
            label: LOCKER_OPEN_PROVIDERS.label,
            order: 'a10'
        });
    }
}

@injectable()
export class LockerProvidersSidebarLink implements LockerSidebarLink {
    readonly id = 'locker.providers';
    readonly label = LockerProvidersWidget.LABEL;
    readonly iconClass = codicon('key');
    readonly commandId = LOCKER_OPEN_PROVIDERS.id;
    readonly order = 20;
}
