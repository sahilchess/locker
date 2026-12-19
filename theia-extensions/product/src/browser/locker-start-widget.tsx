/********************************************************************************
 * Copyright (C) 2020 EclipseSource and others.
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ContributionProvider, environment, isOSX } from '@theia/core';
import { codicon } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable, named } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { GettingStartedWidget } from '@theia/getting-started/lib/browser/getting-started-widget';
import { LOCKER_NEW_CHAT_COMMAND, LOCKER_OPEN_PROVIDERS, LockerProviders, LockerStartSection } from 'locker-core-ext/lib/browser';
import { LOCKER_NAME, LOCKER_TAGLINE } from 'locker-core-ext/lib/common';
import { LockerCommands } from './locker-contribution.js';

/**
 * Locker's start screen: open a folder, pick up a recent project, and see at a glance whether an AI
 * provider is connected. It replaces the content of the framework's welcome page and keeps its widget id,
 * so "Help > Welcome" and the walkthrough commands still lead here.
 */
@injectable()
export class LockerStartWidget extends GettingStartedWidget {

    static readonly START_LABEL = 'Start';

    @inject(LockerProviders)
    protected readonly providers: LockerProviders;

    @inject(ContributionProvider) @named(LockerStartSection)
    protected readonly sections: ContributionProvider<LockerStartSection>;

    protected override recentLimit = 6;

    /** How many models are connected and usable; `undefined` until that is known. */
    protected connectedModels: number | undefined;

    protected override async doInit(): Promise<void> {
        this.addClass('locker-start');
        this.title.iconClass = 'locker-start-tab-icon';
        this.toDispose.push(this.providers.onDidChange(() => this.refreshConnection()));
        for (const section of this.sections.getContributions()) {
            if (section.onDidChange) {
                this.toDispose.push(section.onDidChange(() => this.update()));
            }
        }
        await super.doInit();
        await this.providers.ready;
        this.refreshConnection();
    }

    protected refreshConnection(): void {
        this.providers.getModelChoices().then(models => {
            this.connectedModels = models.length;
            this.update();
        }, () => undefined);
    }

    protected override updateTitle(): void {
        super.updateTitle();
        if (!this.walkthroughService.selectedWalkthrough) {
            this.title.label = LockerStartWidget.START_LABEL;
            this.title.caption = `${LOCKER_NAME}: ${LockerStartWidget.START_LABEL}`;
        }
    }

    protected override render(): React.ReactNode {
        if (this.walkthroughService.selectedWalkthrough) {
            return this.renderSelectedWalkthrough();
        }
        const sections = [...this.sections.getContributions()].sort((a, b) => a.order - b.order);
        return <div className='locker-start-content'>
            {this.renderHero()}
            {this.renderActions()}
            {this.renderConnection()}
            {sections.map(section => <React.Fragment key={section.id}>{section.render()}</React.Fragment>)}
            {this.renderRecentProjects()}
            {this.renderLinks()}
        </div>;
    }

    protected renderHero(): React.ReactNode {
        return <header className='locker-start-hero'>
            <div className='locker-logo locker-start-logo' />
            <div>
                <h1>{LOCKER_NAME}</h1>
                <p className='locker-start-tagline'>{LOCKER_TAGLINE}</p>
                <p className='locker-start-version'>Version {this.applicationInfo?.version ?? '-'}</p>
            </div>
        </header>;
    }

    protected renderActions(): React.ReactNode {
        // On macOS and in the browser one dialog picks files and folders alike; elsewhere they are separate.
        const singleOpenDialog = isOSX || !environment.electron.is();
        return <div className='locker-start-actions'>
            <button className='theia-button locker-start-primary' onClick={singleOpenDialog ? this.doOpen : this.doOpenFolder}>
                <span className={codicon('folder-opened')} />
                Open folder
            </button>
            <button className='theia-button secondary' onClick={() => this.commandRegistry.executeCommand(LOCKER_NEW_CHAT_COMMAND)}>
                <span className={codicon('comment-discussion')} />
                New chat
            </button>
        </div>;
    }

    protected renderConnection(): React.ReactNode {
        if (this.connectedModels === undefined) {
            return undefined;
        }
        const openProviders = (): void => { this.commandRegistry.executeCommand(LOCKER_OPEN_PROVIDERS.id); };
        if (this.connectedModels === 0) {
            return <section className='locker-start-card locker-start-setup'>
                <span className={codicon('key')} />
                <div>
                    <h2>Connect an AI provider</h2>
                    <p>Add an Anthropic or OpenRouter API key to start chatting. It takes a minute, and the key stays on this computer.</p>
                </div>
                <button className='theia-button' onClick={openProviders}>Add a key</button>
            </section>;
        }
        return <p className='locker-start-connected'>
            <span className={codicon('pass')} />
            AI is connected: {this.connectedModels} {this.connectedModels === 1 ? 'model' : 'models'} ready.{' '}
            <a role='button' tabIndex={0} onClick={openProviders} onKeyDown={event => { if (event.key === 'Enter') { openProviders(); } }}>
                Manage keys
            </a>
        </p>;
    }

    protected renderRecentProjects(): React.ReactNode {
        const items = this.recentWorkspaces;
        const paths = this.buildPaths(items);
        return <section className='locker-start-recent'>
            <h2>Recent projects</h2>
            {items.length === 0 && <p className='locker-start-empty'>Projects you open will show up here.</p>}
            <ul>
                {items.slice(0, this.recentLimit).map((item, index) => {
                    const uri = new URI(item);
                    return <li key={item}>
                        <a role='button' tabIndex={0} className='locker-start-project'
                            onClick={() => this.open(uri)}
                            onKeyDown={event => this.openEnter(event, uri)}>
                            <span className={codicon('folder')} />
                            <span className='locker-start-project-name'>{this.labelProvider.getName(uri)}</span>
                            <span className='locker-start-project-path'>{paths[index]}</span>
                        </a>
                    </li>;
                })}
            </ul>
            {items.length > this.recentLimit && <a role='button' tabIndex={0} className='locker-start-more'
                onClick={this.doOpenRecentWorkspace} onKeyDown={this.doOpenRecentWorkspaceEnter}>
                More…
            </a>}
        </section>;
    }

    protected renderLinks(): React.ReactNode {
        const run = (commandId: string) => (): void => { this.commandRegistry.executeCommand(commandId); };
        const link = (label: string, action: () => void): React.ReactNode =>
            <a role='button' tabIndex={0} onClick={action} onKeyDown={event => { if (event.key === 'Enter') { action(); } }}>{label}</a>;
        return <footer className='locker-start-links'>
            {link('Documentation', run(LockerCommands.DOCUMENTATION.id))}
            {link('Report an issue', run(LockerCommands.REPORT_ISSUE.id))}
            {link('Keyboard shortcuts', this.doOpenKeyboardShortcuts)}
            {link('Settings', this.doOpenPreferences)}
        </footer>;
    }
}
