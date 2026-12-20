/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { Command, CommandRegistry } from '@theia/core';
import { AbstractViewContribution, codicon } from '@theia/core/lib/browser';
import { injectable } from '@theia/core/shared/inversify';
import { LOCKER_CATEGORY } from '../../common/locker.js';
import { LockerChangesWidget } from './locker-changes-widget.js';

export const LOCKER_OPEN_CHANGES: Command = {
    id: 'locker.changes.open',
    category: LOCKER_CATEGORY,
    label: 'Show the Changes of This Chat',
    iconClass: codicon('diff-multiple')
};

/** Lower than the explorer's rank, so that Files stays the first tab of the right side. */
const CHANGES_TAB_RANK = 200;

@injectable()
export class LockerChangesContribution extends AbstractViewContribution<LockerChangesWidget> {

    constructor() {
        super({
            widgetId: LockerChangesWidget.ID,
            widgetName: LockerChangesWidget.LABEL,
            defaultWidgetOptions: { area: 'right', rank: CHANGES_TAB_RANK },
            toggleCommandId: 'locker.changes.toggle'
        });
    }

    override registerCommands(commands: CommandRegistry): void {
        super.registerCommands(commands);
        commands.registerCommand(LOCKER_OPEN_CHANGES, {
            execute: () => this.openView({ activate: true, reveal: true })
        });
    }
}
