/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChatViewWidget } from '@theia/ai-chat-ui/lib/browser/chat-view-widget';
import { MessageService, nls } from '@theia/core';
import { injectable } from '@theia/core/shared/inversify';

/**
 * The two notifications Theia's chat view shows when a reply failed, as they start in the language of the
 * interface. The first one continues with the provider's raw error.
 */
const FAILED_REPLY_NOTICES = [
    nls.localize('theia/ai/chat-ui/chatRequestFailedWithDetail', 'Chat request failed: {0}', ''),
    nls.localize('theia/ai/chat-ui/errorChatInvocation', 'An error occurred during chat service invocation.')
];

/**
 * The chat view, without the pop-up that repeats a failed reply in the provider's own words. The chat already
 * explains the failure where it happened (see LockerChatErrorRenderer), so the pop-up only says it a second
 * time, less clearly. When the chat is not on screen, a short pointer to it is shown instead.
 */
@injectable()
export class LockerChatViewWidget extends ChatViewWidget {

    static readonly LOCKER_LABEL = 'Chat';

    protected override init(): void {
        super.init();
        this.messageService = this.withoutFailedReplyNotices(this.messageService);
        // The chat is the middle of the window, not a document: it has a plain name and no close button.
        this.title.label = LockerChatViewWidget.LOCKER_LABEL;
        this.title.caption = LockerChatViewWidget.LOCKER_LABEL;
        this.title.closable = false;
        this.addClass('locker-chat-view');
    }

    protected withoutFailedReplyNotices(messages: MessageService): MessageService {
        return new Proxy(messages, {
            get: (target, property): unknown => {
                const value: unknown = Reflect.get(target, property, target);
                if (typeof value !== 'function') {
                    return value;
                }
                if (property !== 'error') {
                    return value.bind(target);
                }
                return (message: string, ...rest: unknown[]): unknown => {
                    if (typeof message === 'string' && FAILED_REPLY_NOTICES.some(start => message.startsWith(start))) {
                        return this.isVisible ? Promise.resolve(undefined) : target.error('A reply in the chat failed. Open the chat to see why.');
                    }
                    return (value as (...args: unknown[]) => unknown).call(target, message, ...rest);
                };
            }
        });
    }
}
