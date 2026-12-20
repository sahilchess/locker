/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChatViewWidget } from '@theia/ai-chat-ui/lib/browser/chat-view-widget';
import { ApplicationShell } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { injectable } from '@theia/core/shared/inversify';
import { EditorOpenerOptions, EditorWidget } from '@theia/editor/lib/browser';
import { EditorPreviewManager } from '@theia/editor-preview/lib/browser/editor-preview-manager';
import { EditorPreviewWidget } from '@theia/editor-preview/lib/browser/editor-preview-widget';

/**
 * Files open next to the chat, not on top of it: the first one splits the middle of the window with the chat on
 * the left, and later ones join it as tabs. The conversation stays in view while the user reads what the agent
 * changed. Opening a file from anywhere (the file tree, a link in the chat, search) goes the same way.
 *
 * Only the default place changes. A caller that asks for a place gets it, and so does the classic layout,
 * where the chat is not in the middle of the window.
 */
@injectable()
export class LockerEditorManager extends EditorPreviewManager {

    /** The preview manager adds new editors to the plain main area unless told otherwise; tell it where. */
    protected override doOpen(widget: EditorPreviewWidget, uri: URI, options?: EditorOpenerOptions): Promise<void> {
        const widgetOptions = options?.widgetOptions ?? (widget.isAttached ? undefined : this.getDefaultWidgetOptions(widget));
        return super.doOpen(widget, uri, widgetOptions ? { ...options, widgetOptions } : options);
    }

    protected override getDefaultWidgetOptions(widget?: EditorWidget): ApplicationShell.WidgetOptions {
        const fallback = super.getDefaultWidgetOptions(widget);
        if (fallback.area !== 'main' || fallback.ref || fallback.mode) {
            return fallback;
        }
        const chat = this.shell.getWidgetById(ChatViewWidget.ID);
        if (!chat || this.shell.getAreaFor(chat) !== 'main') {
            return fallback;
        }
        const chatTabs = this.shell.getTabBarFor(chat);
        const editorTabs = this.shell.mainAreaTabBars.find(tabs => tabs !== chatTabs && tabs.titles.length > 0);
        const neighbour = editorTabs?.currentTitle?.owner ?? editorTabs?.titles[0]?.owner;
        if (neighbour) {
            return { area: 'main', ref: neighbour, mode: 'tab-after' };
        }
        // Only the chat is in the middle so far, alone in its group or with pages such as Themes: make room beside it.
        return { area: 'main', ref: chat, mode: 'split-right' };
    }
}
