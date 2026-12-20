/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { DisposableCollection } from '@theia/core';
import { BadgeWidget, BoxLayout, BoxPanel, Panel, SidePanelHandler, SideTabBar, Title, Widget } from '@theia/core/lib/browser';
import { SidePanelToolbar } from '@theia/core/lib/browser/shell/side-panel-toolbar';
import { BadgeService } from '@theia/core/lib/browser/badges/badge-service';
import { inject, injectable } from '@theia/core/shared/inversify';

/** Shorter names for the views people switch between most, as they are called in Locker. */
const SHORT_LABELS: Readonly<Record<string, string>> = {
    'explorer-view-container': 'Files',
    'scm-view-container': 'Git',
    'search-view-container': 'Search',
    'debug': 'Debug',
    'vsx-extensions-view-container': 'Extensions',
    'test-view-container': 'Testing',
    'locker-changes': 'Changes'
};

/** Views that keep their name next to their icon even when another view is open. */
const ALWAYS_NAMED = new Set(['explorer-view-container', 'locker-changes']);

/**
 * A side panel without the vertical strip of icons down the edge of the window, which is the most
 * recognisable part of VS Code. Its views are listed instead in a row of tabs at the top of the panel,
 * in the place where the panel's title used to be; the buttons of the current view stay at the right.
 *
 * The strip itself is still there, only hidden: it keeps the views in order and remembers which one is
 * open, and everything in Theia that talks to it keeps working. A panel with no open view takes no space;
 * the buttons in the top bar and the usual shortcuts bring it back.
 */
@injectable()
export class LockerSidePanelHandler extends SidePanelHandler {

    @inject(BadgeService)
    protected readonly badges: BadgeService;

    /** The column holding the view switcher, the view's toolbar and the views. Hidden while no view is open. */
    protected contentPanel: Widget | undefined;
    protected switcher: HTMLElement | undefined;
    protected readonly titleListeners = new DisposableCollection();
    protected readonly watchedTitles = new Set<Title<Widget>>();

    protected override createToolbar(): SidePanelToolbar {
        const toolbar = super.createToolbar();
        toolbar.addClass('locker-panel-header');
        const switcher = document.createElement('div');
        switcher.className = 'locker-panel-switcher';
        switcher.setAttribute('role', 'tablist');
        switcher.setAttribute('aria-label', this.side === 'left' ? 'Left panel' : 'Right panel');
        toolbar.node.insertBefore(switcher, toolbar.node.firstChild);
        this.switcher = switcher;
        this.badges.onDidChangeBadges(() => this.renderSwitcher());
        return toolbar;
    }

    /**
     * The hidden strip has no height, so Theia would count every tab as overflowing and move each view the user
     * opens to the front, which reorders the switcher on every click and makes the panel toggle reopen the wrong
     * view. With the strip hidden nothing overflows.
     */
    protected override createSideBar(): SideTabBar {
        const bar = super.createSideBar();
        const noOverflow = bar as unknown as { computeOverflowingTabsData(): void; revealTab(index: number): Promise<void> };
        noOverflow.computeOverflowingTabsData = () => { /* nothing overflows a hidden strip */ };
        noOverflow.revealTab = () => Promise.resolve();
        // Moving a tab (Locker puts Chats first) or adding one does not refresh the panel, so redraw the switcher.
        bar.tabMoved.connect(() => this.renderSwitcher());
        bar.tabAdded.connect(() => this.renderSwitcher());
        return bar;
    }

    protected override createContainer(): Panel {
        const container = super.createContainer();
        const [sidebar, content] = (container.layout as BoxLayout).widgets;
        // The strip of icons: hidden, not removed (see the class comment).
        sidebar.hide();
        sidebar.addClass('locker-hidden-activity-bar');
        this.contentPanel = content;
        content.addClass('locker-panel-content');
        (container as BoxPanel).addClass('locker-side-panel');
        return container;
    }

    override refresh(): void {
        super.refresh();
        // eslint-disable-next-line no-null/no-null
        const collapsed = this.tabBar.currentTitle === null;
        this.contentPanel?.setHidden(collapsed);
        // Without the icon strip there is nothing to show while collapsed, so the column (and its sash) goes away
        // instead of leaving an empty strip the width of the hidden icons.
        if (collapsed) {
            this.container.hide();
        }
        this.renderSwitcher();
    }

    protected visibleTitles(): Title<Widget>[] {
        return this.tabBar.titles.filter(title => !this.itemVisibility.isHidden(title.owner.id));
    }

    protected badgeOf(widget: Widget): number | undefined {
        const value = BadgeWidget.is(widget) ? widget.badge : this.badges.getBadge(widget)?.value;
        return typeof value === 'number' && value > 0 ? value : undefined;
    }

    /** Labels change (a view gets its name once it has started) and badges come and go, so each title is watched. */
    protected watch(titles: Title<Widget>[]): void {
        for (const title of titles) {
            if (this.watchedTitles.has(title)) {
                continue;
            }
            this.watchedTitles.add(title);
            const render = (): void => this.renderSwitcher();
            title.changed.connect(render);
            this.titleListeners.push({ dispose: () => title.changed.disconnect(render) });
            if (BadgeWidget.is(title.owner)) {
                this.titleListeners.push(title.owner.onDidChangeBadge(render));
            }
        }
    }

    protected renderSwitcher(): void {
        const switcher = this.switcher;
        if (!switcher) {
            return;
        }
        const titles = this.visibleTitles();
        this.watch(titles);
        const current = this.tabBar.currentTitle;
        // The open view and the two that matter most on the files side get their names; the rest are icons.
        switcher.replaceChildren(...titles.map(title => {
            const button = document.createElement('button');
            const selected = title === current;
            const label = SHORT_LABELS[title.owner.id] ?? title.label;
            button.type = 'button';
            button.className = 'locker-panel-tab' + (selected ? ' locker-panel-tab-selected' : '');
            button.setAttribute('role', 'tab');
            button.setAttribute('aria-selected', String(selected));
            button.title = title.caption || label;
            const icon = document.createElement('span');
            icon.className = `locker-panel-tab-icon ${title.iconClass}`;
            button.appendChild(icon);
            if (selected || ALWAYS_NAMED.has(title.owner.id)) {
                const text = document.createElement('span');
                text.className = 'locker-panel-tab-label';
                text.textContent = label;
                button.appendChild(text);
            } else {
                button.setAttribute('aria-label', label);
            }
            const badge = this.badgeOf(title.owner);
            if (badge !== undefined) {
                const count = document.createElement('span');
                count.className = 'locker-panel-tab-badge';
                count.textContent = badge > 99 ? '99+' : String(badge);
                button.appendChild(count);
            }
            button.addEventListener('click', () => this.activate(title.owner.id));
            return button;
        }));
    }
}
