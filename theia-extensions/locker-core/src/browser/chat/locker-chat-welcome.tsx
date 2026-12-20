/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChatViewWidget } from '@theia/ai-chat-ui/lib/browser/chat-view-widget';
import { IdeChatWelcomeMessageProvider } from '@theia/ai-ide/lib/browser/ide-chat-welcome-message-provider';
import { ContributionProvider, PreferenceScope } from '@theia/core';
import { codicon, WidgetManager } from '@theia/core/lib/browser';
import { inject, injectable, named } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { WorkspaceCommands } from '@theia/workspace/lib/browser/workspace-commands';
import { LOCKER_NAME } from '../../common/locker.js';
import { LOCKER_OPEN_PROVIDERS } from '../providers/locker-providers-contribution.js';
import { LockerChatStarters } from './locker-chat-starters.js';
import { LockerMark } from './locker-mark.js';

const ENABLE_AI_PREFERENCE = 'ai-features.AiEnable.enableAI';

/**
 * What an empty chat shows. The framework's version talks about its own configuration pages and a setup
 * walkthrough; in Locker the one thing a new user has to do is add a key under "Providers & keys", so every
 * state that blocks the chat says what is wrong in one sentence and offers the one button that fixes it.
 */
@injectable()
export class LockerChatWelcomeMessageProvider extends IdeChatWelcomeMessageProvider {

    @inject(ContributionProvider) @named(LockerChatStarters)
    protected readonly starters: ContributionProvider<LockerChatStarters>;

    @inject(WidgetManager)
    protected readonly widgetManager: WidgetManager;

    protected override init(): void {
        super.init();
        for (const source of this.starters.getContributions()) {
            if (source.onDidChange) {
                this.toDispose.push(source.onDidChange(() => this.notifyStateChanged()));
            }
        }
    }

    protected override openAiConfiguration = (): Promise<unknown> => this.commandRegistry.executeCommand(LOCKER_OPEN_PROVIDERS.id);

    /** Puts an example request into the chat input, ready to edit or send. */
    protected readonly useStarter = (text: string): void => {
        const editor = this.widgetManager.tryGetWidget<ChatViewWidget>(ChatViewWidget.ID)?.inputWidget.editor;
        if (!editor) {
            return;
        }
        const control = editor.getControl();
        control.setValue(text);
        const model = control.getModel();
        if (model) {
            const line = model.getLineCount();
            control.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
        }
        editor.focus();
    };

    protected readonly manageTrust = (): void => {
        this.commandRegistry.executeCommand(WorkspaceCommands.MANAGE_WORKSPACE_TRUST.id);
    };

    protected readonly turnAiOn = (): void => {
        this.preferenceService.set(ENABLE_AI_PREFERENCE, true, PreferenceScope.User);
    };

    /** The framework decides between "ready" and "no model" here; Locker has no way to skip the model check. */
    override renderWelcomeMessage(): React.ReactNode {
        return this.hasReadyModels ? this.renderWelcomeScreen() : this.renderModelConfigurationScreen();
    }

    protected override renderWelcomeScreen(): React.ReactNode {
        return <div className='theia-WelcomeMessage theia-WelcomeMessage-Compact locker-chat-welcome' key='locker-welcome'>
            <LockerMark className='theia-WelcomeMessage-Logo locker-mark' size={40} />
            <div className='theia-WelcomeMessage-Content'>
                <h2>What do you want to build?</h2>
                <p>
                    Describe a change, a bug or a question. {LOCKER_NAME} reads your project and asks before it
                    changes files or runs commands.
                </p>
                <p className='locker-chat-welcome-hint'>
                    Type <kbd>@</kbd> to pick an agent and <kbd>#</kbd> to attach a file.
                </p>
            </div>
            {this.renderStarters()}
            {this.renderDefaultAgentAlert()}
        </div>;
    }

    /** A few example requests to start from. Choosing one fills the input and does not send it. */
    protected renderStarters(): React.ReactNode {
        const texts = [...new Set(this.starters.getContributions().flatMap(source => source.getStarters()))].slice(0, 4);
        if (texts.length === 0) {
            return undefined;
        }
        return <div className='locker-chat-starters' role='group' aria-label='Example requests'>
            {texts.map(text => <button key={text} type='button' className='locker-chat-starter' title='Put this into the message box' onClick={() => this.useStarter(text)}>
                {text}
            </button>)}
        </div>;
    }

    /** The framework's setup walkthrough describes its own settings pages, not Locker's. */
    protected override renderWalkthroughAction(): React.ReactNode {
        return undefined;
    }

    protected override renderModelConfigurationScreen(): React.ReactNode {
        return <div className='theia-WelcomeMessage theia-WelcomeMessage-Main locker-chat-welcome' key='locker-connect'>
            <LockerMark className='theia-WelcomeMessage-Logo locker-mark' size={40} />
            <div className='theia-WelcomeMessage-Content'>
                <h2>Connect an AI provider</h2>
                <p>
                    {LOCKER_NAME} works with your own API key. Add one from Anthropic, OpenRouter, OpenAI or Google
                    and this chat is ready. Keys are kept in your system keychain.
                </p>
            </div>
            <div className='theia-WelcomeMessage-Actions'>
                <button className='theia-button main' onClick={this.openAiConfiguration}>
                    <span className={codicon('key')} /> Open Providers &amp; keys
                </button>
            </div>
        </div>;
    }

    protected override renderTrustRestrictedMessage(): React.ReactNode {
        return <div className='theia-WelcomeMessage theia-WelcomeMessage-Main theia-WelcomeMessage-Disabled locker-chat-welcome' key='locker-untrusted'>
            <LockerMark className='theia-WelcomeMessage-Logo locker-mark' size={40} />
            <div className='theia-WelcomeMessage-Content'>
                <h2>AI is paused in this folder</h2>
                <p>
                    The agent can read files and run commands here, so {LOCKER_NAME} only uses AI in folders you trust.
                </p>
            </div>
            <div className='theia-WelcomeMessage-Actions'>
                <button className='theia-button main' onClick={this.manageTrust}>
                    <span className={codicon('shield')} /> Manage Workspace Trust
                </button>
            </div>
        </div>;
    }

    protected override renderPreferenceDisabledMessage(): React.ReactNode {
        return <div className='theia-WelcomeMessage theia-WelcomeMessage-Main theia-WelcomeMessage-Disabled locker-chat-welcome' key='locker-ai-off'>
            <LockerMark className='theia-WelcomeMessage-Logo locker-mark' size={40} />
            <div className='theia-WelcomeMessage-Content'>
                <h2>AI features are turned off</h2>
                <p>The chat and the agent are switched off in the settings.</p>
            </div>
            <div className='theia-WelcomeMessage-Actions'>
                <button className='theia-button main' onClick={this.turnAiOn}>Turn AI on</button>
            </div>
        </div>;
    }
}
