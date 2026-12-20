/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { ChatRequestModel, ChatService, ChatSession, MarkdownChatResponseContentImpl, MutableChatRequestModel } from '@theia/ai-chat/lib/common';
import { Disposable, Emitter, Event, MessageService, PreferenceService } from '@theia/core';
import { StorageService } from '@theia/core/lib/browser';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import debounce from '@theia/core/shared/lodash.debounce';
import {
    budgetReached, ChatCost, DEFAULT_MESSAGE_BUDGET_USD, formatBudget, MESSAGE_BUDGET_PREFERENCE, MessageCost, openRouterPrice, priceMessage, readMessageCost,
    sumChatCost
} from '../../common/cost/chat-cost.js';
import { builtinPrice, ModelPrice } from '../../common/cost/prices.js';
import { OPENROUTER_MODEL_PREFIX } from '../../common/provider-protocol.js';
import { readUserOwnedSetting } from '../../common/user-owned-ai-settings.js';
import { LockerProviders } from '../providers/locker-providers.js';

const STORAGE_KEY = 'locker.chat-costs';
/** Chats whose numbers are kept. The ones that were not used for the longest time go first. */
const MAX_STORED_CHATS = 100;
const RECOMPUTE_DELAY_MS = 250;
const SAVE_DELAY_MS = 2000;

interface StoredChat {
    updated: number;
    /** Request id -> what answering that message cost. */
    messages: Record<string, MessageCost>;
}

/**
 * The cost meter: an estimate of what the open chat has cost so far, from the token counts the provider
 * reports and the provider's list prices.
 *
 * Theia keeps the token counts of every model call only while the window is open, so the totals of each
 * message are saved here as they come in. That is what lets a chat that is continued after a restart show
 * the cost of all of it.
 *
 * It also enforces the message budget: when one message has cost more than the user allows, the agent is
 * stopped and the user is told why. That holds for every chat, not only the open one: an agent keeps
 * working, and spending, in a chat the user has switched away from.
 */
@injectable()
export class LockerChatCostService {

    @inject(ChatService)
    protected readonly chatService: ChatService;

    @inject(StorageService)
    protected readonly storage: StorageService;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(MessageService)
    protected readonly messages: MessageService;

    @inject(LockerProviders)
    protected readonly providers: LockerProviders;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange: Event<void> = this.onDidChangeEmitter.event;

    /** The open chat, whose cost is shown. */
    protected session: ChatSession | undefined;
    /** Chat id -> what stops listening to that chat. Every chat is listened to, for the budget. */
    protected readonly watched = new Map<string, Disposable>();
    protected stored = new Map<string, StoredChat>();
    protected loaded = false;
    protected cost: ChatCost | undefined;
    /** OpenRouter's prices by its model id. Asked for the first time a chat uses one of its models. */
    protected openRouterPrices: Map<string, ModelPrice> | undefined;
    protected openRouterPricesRequested = false;
    /** Messages the budget already stopped, so that each is stopped and explained once. */
    protected readonly stoppedForBudget = new Set<string>();

    protected readonly saveSoon = debounce(() => this.save(), SAVE_DELAY_MS, { maxWait: 10000 });

    @postConstruct()
    protected init(): void {
        this.chatService.onSessionEvent(event => {
            if (event.type === 'deleted' && this.stored.delete(event.sessionId)) {
                this.saveSoon();
            }
            this.follow();
        });
        this.load().then(() => this.follow());
    }

    /** The estimate for the open chat. `undefined` when no chat is open. */
    get current(): ChatCost | undefined {
        return this.cost;
    }

    protected async load(): Promise<void> {
        try {
            const data = await this.storage.getData<Record<string, unknown>>(STORAGE_KEY, {});
            for (const [chatId, value] of Object.entries(data ?? {})) {
                const chat = readStoredChat(value);
                if (chat) {
                    this.stored.set(chatId, chat);
                }
            }
        } catch (error) {
            console.warn('Locker: could not read the saved chat costs.', error);
        }
        this.loaded = true;
    }

    protected async save(): Promise<void> {
        const newestFirst = [...this.stored.entries()].sort((a, b) => b[1].updated - a[1].updated).slice(0, MAX_STORED_CHATS);
        this.stored = new Map(newestFirst);
        try {
            await this.storage.setData(STORAGE_KEY, Object.fromEntries(newestFirst));
        } catch (error) {
            console.warn('Locker: could not save the chat costs.', error);
        }
    }

    /** Catches up with the chats there are now, and with which of them is open. */
    protected follow(): void {
        if (!this.loaded) {
            return;
        }
        const sessions = this.chatService.getSessions();
        for (const [chatId, listener] of this.watched) {
            if (!sessions.some(session => session.id === chatId)) {
                listener.dispose();
                this.watched.delete(chatId);
            }
        }
        for (const session of sessions) {
            if (!this.watched.has(session.id)) {
                this.watch(session);
            }
        }
        const open = this.chatService.getActiveSession();
        if (open?.id !== this.session?.id) {
            this.session = open;
            if (open) {
                this.recompute(open.id);
            } else {
                this.setCost(undefined);
            }
        }
    }

    protected watch(session: ChatSession): void {
        const chatId = session.id;
        const recomputeSoon = debounce(() => this.recompute(chatId), RECOMPUTE_DELAY_MS, { maxWait: 1000 });
        const listener = session.model.onDidChange(() => recomputeSoon());
        this.watched.set(chatId, Disposable.create(() => {
            listener.dispose();
            recomputeSoon.cancel();
        }));
    }

    /** Works out what a chat has cost, keeps the numbers, and stops its running message if that is over budget. */
    protected recompute(chatId: string): void {
        const session = this.chatService.getSession(chatId);
        if (!session) {
            return;
        }
        const known = this.stored.get(session.id)?.messages ?? {};
        const messages: Record<string, MessageCost> = {};
        const requests = session.model.getRequests();
        let learned = false;
        for (const request of requests) {
            const live = this.priceLive(request);
            const saved = known[request.id];
            if (live && (!saved || live.usage.requests >= saved.usage.requests)) {
                messages[request.id] = live;
                learned = learned || !saved || live.usage.requests !== saved.usage.requests || live.usd !== saved.usd;
            } else if (saved) {
                messages[request.id] = saved;
            } else {
                const last = this.priceLastCallOnly(request);
                if (last) {
                    messages[request.id] = last;
                }
            }
        }
        if (learned) {
            // Only what was counted in full is worth keeping; a partly counted message is worked out again next time.
            const complete = Object.fromEntries(Object.entries(messages).filter(([, message]) => !message.partial));
            this.stored.set(session.id, { updated: Date.now(), messages: complete });
            this.saveSoon();
        }
        if (session.id === this.session?.id) {
            this.setCost(sumChatCost(Object.values(messages)));
        }
        const latest = requests.at(-1);
        if (latest && messages[latest.id]) {
            this.enforceBudget(session, latest, messages[latest.id]);
        }
    }

    /** The cost of a message from the model calls made in this window. `undefined` when there are none. */
    protected priceLive(request: ChatRequestModel): MessageCost | undefined {
        const calls = request instanceof MutableChatRequestModel ? request.response.tokenUsageEntries : [];
        return calls.length > 0 ? priceMessage(request.response.languageModel, calls, model => this.priceOf(model)) : undefined;
    }

    /**
     * A chat that was saved before Locker kept its own numbers still knows the last model call of each message.
     * Better than nothing, and marked as only part of the picture.
     */
    protected priceLastCallOnly(request: ChatRequestModel): MessageCost | undefined {
        const last = request.response.tokenUsage;
        return last && { ...priceMessage(request.response.languageModel, [last], model => this.priceOf(model)), partial: true };
    }

    protected priceOf(model: string): ModelPrice | undefined {
        if (model.startsWith(OPENROUTER_MODEL_PREFIX)) {
            if (!this.openRouterPrices) {
                this.requestOpenRouterPrices();
            }
            return this.openRouterPrices?.get(model.slice(OPENROUTER_MODEL_PREFIX.length));
        }
        return builtinPrice(model);
    }

    /** OpenRouter's model list has the prices. Only asked for once a chat uses an OpenRouter model. */
    protected requestOpenRouterPrices(): void {
        if (this.openRouterPricesRequested) {
            return;
        }
        this.openRouterPricesRequested = true;
        this.providers.getOpenRouterCatalog().then(models => {
            const prices = new Map<string, ModelPrice>();
            for (const model of models) {
                const price = openRouterPrice(model);
                if (price) {
                    prices.set(model.id, price);
                }
            }
            this.openRouterPrices = prices;
            [...this.watched.keys()].forEach(chatId => this.recompute(chatId));
        }, error => {
            console.warn('Locker: no OpenRouter prices for the cost estimate.', error);
            // Try again the next time a chat needs them, not on every keystroke of this one.
            setTimeout(() => this.openRouterPricesRequested = false, 60_000);
        });
    }

    protected enforceBudget(session: ChatSession, request: ChatRequestModel, cost: MessageCost): void {
        if (this.stoppedForBudget.has(request.id) || !ChatRequestModel.isInProgress(request)) {
            return;
        }
        // The user's own setting: a settings file in the project must not be able to lift the limit.
        const budget = readUserOwnedSetting<number>(this.preferences, MESSAGE_BUDGET_PREFERENCE) ?? DEFAULT_MESSAGE_BUDGET_USD;
        if (!budgetReached(cost, budget)) {
            return;
        }
        this.stoppedForBudget.add(request.id);
        const limit = formatBudget(budget);
        if (request instanceof MutableChatRequestModel) {
            request.response.response.addContent(new MarkdownChatResponseContentImpl(
                `\n\n**Paused: this message reached your budget of ${limit}.** It has cost about ${formatBudget(cost.usd)} so far (an estimate). ` +
                'Send "continue" to let the agent go on with a fresh budget, or change the limit in Settings under "Message Budget".'
            ));
        }
        this.chatService.cancelRequest(session.id, request.id);
        const where = session.id === this.session?.id ? '' : session.title ? ` in the chat "${session.title}"` : ' in another chat';
        this.messages.warn(`Locker paused the agent${where}: this message reached your budget of ${limit} (estimated cost). ` +
            'Send "continue" to go on, or change "Message Budget" in Settings.');
    }

    protected setCost(cost: ChatCost | undefined): void {
        this.cost = cost;
        this.onDidChangeEmitter.fire();
    }
}

function readStoredChat(value: unknown): StoredChat | undefined {
    if (!value || typeof value !== 'object') {
        return undefined;
    }
    const record = value as { updated?: unknown; messages?: unknown };
    if (!record.messages || typeof record.messages !== 'object') {
        return undefined;
    }
    const messages: Record<string, MessageCost> = {};
    for (const [requestId, saved] of Object.entries(record.messages)) {
        const message = readMessageCost(saved);
        if (message) {
            messages[requestId] = message;
        }
    }
    return { updated: typeof record.updated === 'number' ? record.updated : 0, messages };
}
