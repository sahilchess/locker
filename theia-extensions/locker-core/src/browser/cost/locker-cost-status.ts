/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { StatusBar, StatusBarAlignment } from '@theia/core/lib/browser/status-bar/status-bar';
import { inject, injectable } from '@theia/core/shared/inversify';
import { describeChatCost, explainChatCost } from '../../common/cost/chat-cost.js';
import { LockerChatCostService } from './locker-chat-cost.js';

const STATUS_ID = 'locker-chat-cost';
/** Far to the left of the right-hand group, next to where the chat is. */
const STATUS_PRIORITY = 10_000;

/** Shows the cost meter in the status bar, right under the chat: "≈ $0.04 this chat". */
@injectable()
export class LockerCostStatusContribution implements FrontendApplicationContribution {

    @inject(StatusBar)
    protected readonly statusBar: StatusBar;

    @inject(LockerChatCostService)
    protected readonly costs: LockerChatCostService;

    protected shown: string | undefined;

    onStart(): void {
        this.costs.onDidChange(() => this.update());
        this.update();
    }

    protected update(): void {
        const cost = this.costs.current;
        const text = cost && describeChatCost(cost);
        if (!cost || !text) {
            if (this.shown !== undefined) {
                this.shown = undefined;
                this.statusBar.removeElement(STATUS_ID);
            }
            return;
        }
        const tooltip = explainChatCost(cost).join('\n');
        const signature = `${text}\n${tooltip}`;
        if (signature === this.shown) {
            return;
        }
        this.shown = signature;
        this.statusBar.setElement(STATUS_ID, {
            text: `$(credit-card) ${text}`,
            name: 'Estimated cost of this chat',
            tooltip,
            alignment: StatusBarAlignment.RIGHT,
            priority: STATUS_PRIORITY
        });
    }
}
