/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { AISessionsWidget } from '@theia/ai-ide/lib/browser/ai-sessions-widget';
import { CommandRegistry, ContributionProvider } from '@theia/core';
import { codicon, Message } from '@theia/core/lib/browser';
import { inject, injectable, named, postConstruct } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { LOCKER_NEW_CHAT_COMMAND } from './locker-layout.js';
import { LockerSidebarLink } from './locker-sidebar-link.js';

/**
 * Locker's left sidebar: a "New chat" button, the previous chats, and links to the settings pages.
 *
 * It takes the place of Theia AI's sessions view (same widget id, so layouts and the view's commands keep
 * working) and renders that view's session list in the middle.
 */
@injectable()
export class LockerSidebarWidget extends AISessionsWidget {

    static readonly SIDEBAR_LABEL = 'Chats';

    @inject(CommandRegistry)
    protected readonly commands: CommandRegistry;

    @inject(ContributionProvider) @named(LockerSidebarLink)
    protected readonly links: ContributionProvider<LockerSidebarLink>;

    @postConstruct()
    protected override init(): void {
        super.init();
        this.title.label = LockerSidebarWidget.SIDEBAR_LABEL;
        this.title.caption = LockerSidebarWidget.SIDEBAR_LABEL;
        this.title.iconClass = codicon('comment-discussion');
        this.addClass('locker-sidebar');
        this.node.tabIndex = -1;
        // Links appear and disappear with their commands (for example once an extension has finished starting).
        this.toDispose.push(this.commands.onCommandsChanged(() => this.update()));
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        (this.node.querySelector<HTMLElement>('.locker-sidebar-new-chat') ?? this.node).focus();
    }

    protected newChat = (): void => {
        this.commands.executeCommand(LOCKER_NEW_CHAT_COMMAND);
    };

    protected override render(): React.ReactNode {
        const links = this.links.getContributions()
            .filter(link => this.commands.getCommand(link.commandId) && this.commands.isEnabled(link.commandId))
            .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label));
        return <div className='locker-sidebar-content'>
            <div className='locker-sidebar-top'>
                <button className='theia-button locker-sidebar-new-chat' onClick={this.newChat}>
                    <span className={codicon('add')} />
                    New chat
                </button>
            </div>
            <div className='locker-sidebar-sessions'>
                {super.render()}
            </div>
            <nav className='locker-sidebar-links' aria-label='Locker'>
                {links.map(link => <button
                    key={link.id}
                    className='locker-sidebar-link'
                    title={link.tooltip ?? link.label}
                    onClick={() => this.commands.executeCommand(link.commandId)}>
                    <span className={link.iconClass} />
                    <span>{link.label}</span>
                </button>)}
            </nav>
        </div>;
    }
}
