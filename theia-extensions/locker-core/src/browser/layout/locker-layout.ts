/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { AI_CHAT_HOME } from '@theia/ai-chat-ui/lib/browser/chat-view-commands';
import { ChatViewWidget } from '@theia/ai-chat-ui/lib/browser/chat-view-widget';
import { AISessionsWidget } from '@theia/ai-ide/lib/browser/ai-sessions-widget';
import { CommandRegistry } from '@theia/core';
import { ApplicationShell, codicon, CommonCommands, FrontendApplicationContribution } from '@theia/core/lib/browser';
import { FrontendApplicationStateService } from '@theia/core/lib/browser/frontend-application-state';
import { PerspectiveContribution, PerspectiveService } from '@theia/core/lib/browser/perspective-service';
import { inject, injectable } from '@theia/core/shared/inversify';
import { EXPLORER_VIEW_CONTAINER_ID } from '@theia/navigator/lib/browser';
import { SCM_VIEW_CONTAINER_ID } from '@theia/scm/lib/browser/scm-contribution';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { LOCKER_NAME } from '../../common/locker.js';
import { LOCKER_CHANGES_WIDGET_ID } from '../changes/locker-changes-widget.js';
import { LockerSidebarLink } from './locker-sidebar-link.js';

export const LOCKER_PERSPECTIVE_ID = 'locker';

/** Opens the start screen. The command belongs to the welcome view, which the product extension replaces. */
export const LOCKER_START_SCREEN_COMMAND = 'getting.started.widget';

/** Starts a new chat in the chat view. */
export const LOCKER_NEW_CHAT_COMMAND = AI_CHAT_HOME.id;

/** Lower than the rank of every built-in view of the left side (the explorer has 100). */
const CHATS_TAB_RANK = 1;
const SIDEBAR_WIDTH_RATIO = 0.18;
const SIDEBAR_MIN_WIDTH = 240;
const SIDEBAR_MAX_WIDTH = 320;
const FILES_WIDTH_RATIO = 0.22;
const FILES_MIN_WIDTH = 280;
const FILES_MAX_WIDTH = 420;

/**
 * Locker's agent-first layout: chats on the left, the conversation in the middle, the project's files and
 * changes on the right. The classic editor-first layout stays available as the "Default" perspective.
 */
@injectable()
export class LockerPerspectiveContribution implements PerspectiveContribution {

    registerPerspectives(service: PerspectiveService): void {
        service.registerPerspective({
            id: LOCKER_PERSPECTIVE_ID,
            label: LOCKER_NAME,
            // Views are revealed in this order, so the last one of an area ends up in front: the files.
            viewPlacements: new Map<string, ApplicationShell.Area>([
                [ChatViewWidget.ID, 'main'],
                [AISessionsWidget.ID, 'left'],
                [SCM_VIEW_CONTAINER_ID, 'right'],
                [LOCKER_CHANGES_WIDGET_ID, 'right'],
                [EXPLORER_VIEW_CONTAINER_ID, 'right']
            ]),
            // No primary views: activating one waits up to two seconds for it to take the focus, which a
            // view cannot do while the window is still starting. The chat gets the focus once it is ready.
            chromeOptions: { collapseAreas: ['bottom'] }
        });
    }
}

@injectable()
export class LockerLayoutContribution implements FrontendApplicationContribution {

    @inject(PerspectiveService)
    protected readonly perspectives: PerspectiveService;

    @inject(WorkspaceService)
    protected readonly workspaces: WorkspaceService;

    @inject(CommandRegistry)
    protected readonly commands: CommandRegistry;

    @inject(FrontendApplicationStateService)
    protected readonly stateService: FrontendApplicationStateService;

    @inject(ApplicationShell)
    protected readonly shell: ApplicationShell;

    /** Set when there was no saved layout to restore, i.e. the first time a folder is opened in Locker. */
    protected freshLayout = false;

    initializeLayout(): void {
        this.freshLayout = true;
    }

    /**
     * A window without a saved layout starts in Locker's layout. A window that has one keeps whatever the
     * user left it in, including the classic layout if they switched to it.
     */
    async onDidInitializeLayout(): Promise<void> {
        if (this.freshLayout) {
            await this.perspectives.switchPerspective(LOCKER_PERSPECTIVE_ID);
            await this.putChatsFirst();
            await this.sizeSidePanels();
        }
    }

    /**
     * The chats are what the left side is for, so their tab leads the activity bar instead of trailing the
     * search, debug and extension views. The rank is saved with the layout, so the order survives a restart.
     */
    protected async putChatsFirst(): Promise<void> {
        const chats = this.shell.getWidgetById(AISessionsWidget.ID);
        if (chats && this.shell.getAreaFor(chats) === 'left') {
            // Adding a view again is the public way to give it a rank; the tab itself is moved by hand,
            // because a view that is already in the panel keeps its place.
            await this.shell.addWidget(chats, { area: 'left', rank: CHATS_TAB_RANK });
            this.shell.leftPanelHandler.tabBar.insertTab(0, chats.title);
            await this.shell.revealWidget(AISessionsWidget.ID);
        }
    }

    /**
     * Moving the views around before the window is shown leaves the side panels at their minimum width,
     * because their sizes are measured while they are still animating. Give them proper widths once.
     */
    protected async sizeSidePanels(): Promise<void> {
        await this.shell.pendingUpdates;
        const width = document.body.clientWidth;
        const clamp = (value: number, min: number, max: number): number => Math.round(Math.min(max, Math.max(min, value)));
        this.shell.leftPanelHandler.resize(clamp(width * SIDEBAR_WIDTH_RATIO, SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH));
        this.shell.rightPanelHandler.resize(clamp(width * FILES_WIDTH_RATIO, FILES_MIN_WIDTH, FILES_MAX_WIDTH));
        await this.shell.pendingUpdates;
    }

    onStart(): void {
        this.stateService.reachedState('ready').then(() => this.focusFirstView());
    }

    /**
     * With no folder open there is nothing to chat about yet, so the start screen comes to the front.
     * In a fresh window with a folder, the chat gets the focus so the user can start typing.
     */
    protected async focusFirstView(): Promise<void> {
        await this.workspaces.roots;
        if (!this.workspaces.opened) {
            if (this.commands.getCommand(LOCKER_START_SCREEN_COMMAND)) {
                await this.commands.executeCommand(LOCKER_START_SCREEN_COMMAND);
            }
        } else if (this.freshLayout) {
            await this.shell.activateWidget(ChatViewWidget.ID);
        }
    }
}

export const LockerAiSettingsSidebarLink: LockerSidebarLink = {
    id: 'locker.ai-settings',
    label: 'AI settings',
    iconClass: codicon('settings'),
    commandId: 'aiConfiguration:open',
    order: 80,
    tooltip: 'Agents, prompts, local models and other AI settings'
};

export const LockerSettingsSidebarLink: LockerSidebarLink = {
    id: 'locker.settings',
    label: 'Settings',
    iconClass: codicon('settings-gear'),
    commandId: CommonCommands.OPEN_PREFERENCES.id,
    order: 90
};
