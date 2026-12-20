/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChatResponseContent, ErrorChatResponseContent } from '@theia/ai-chat/lib/common';
import { ChatResponsePartRenderer } from '@theia/ai-chat-ui/lib/browser/chat-response-part-renderer';
import { ResponseNode } from '@theia/ai-chat-ui/lib/browser/chat-tree-view';
import { CommandRegistry } from '@theia/core';
import { codicon } from '@theia/core/lib/browser';
import { inject, injectable } from '@theia/core/shared/inversify';
import * as React from '@theia/core/shared/react';
import { ChatErrorExplanation, explainChatError, redactKeys } from '../../common/chat-errors.js';
import { LOCKER_OPEN_PROVIDERS } from '../providers/locker-providers-contribution.js';
import { LOCKER_PROVIDERS_WIDGET_LABEL } from '../providers/locker-providers-widget.js';

/** Above Theia's own renderer for a failed reply (10). */
const PRIORITY = 15;

/**
 * Shows a failed reply in plain words: what went wrong and what to do next, instead of the provider's raw
 * error. The raw message stays one click away, with anything that looks like a key hidden.
 */
@injectable()
export class LockerChatErrorRenderer implements ChatResponsePartRenderer<ErrorChatResponseContent> {

    @inject(CommandRegistry)
    protected readonly commands: CommandRegistry;

    canHandle(response: ChatResponseContent): number {
        return ErrorChatResponseContent.is(response) ? PRIORITY : -1;
    }

    render(response: ErrorChatResponseContent, parentNode: ResponseNode): React.ReactNode {
        // The model that was asked says which provider the advice is about. It is not known when no model could be picked at all.
        const explained = explainChatError(response.error, { modelId: parentNode.response.languageModel });
        return <LockerChatError
            explained={explained}
            original={redactKeys(response.error.message).trim()}
            onOpenProviders={() => { this.commands.executeCommand(LOCKER_OPEN_PROVIDERS.id); }}
        />;
    }
}

interface LockerChatErrorProps {
    explained: ChatErrorExplanation;
    /** What the provider or Theia AI said, word for word, without keys. */
    original: string;
    onOpenProviders: () => void;
}

const LockerChatError: React.FC<LockerChatErrorProps> = ({ explained, original, onOpenProviders }) => {
    // A reply the user stopped is not a failure, so it is not shown in red.
    const stopped = explained.kind === 'cancelled';
    return <div className={`locker-chat-error${stopped ? ' locker-chat-error-stopped' : ''}`}>
        <div className='locker-chat-error-title'>
            <span className={`locker-chat-error-icon ${codicon(stopped ? 'circle-slash' : 'error')}`} />
            <span>{explained.title}</span>
        </div>
        <div className='locker-chat-error-detail'>{explained.detail}</div>
        {explained.openProviders && <div className='locker-chat-error-actions'>
            <button className='theia-button secondary' onClick={onOpenProviders}>Open {LOCKER_PROVIDERS_WIDGET_LABEL}</button>
        </div>}
        {original && <details className='locker-chat-error-original'>
            <summary>Details</summary>
            <pre>{original}</pre>
        </details>}
    </div>;
};
