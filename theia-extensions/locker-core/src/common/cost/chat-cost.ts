/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { addUsage, EMPTY_USAGE, estimateRequestCost, formatTokens, formatUsd, TokenUsage, UsageTotals } from './cost.js';
import { ModelPrice, PRICES_CHECKED_ON } from './prices.js';

/** What answering one chat message used, summed over every model call the agent made for it. */
export interface MessageCost {
    /** The model that answered, as it is named in the model picker's settings. */
    model?: string;
    usage: UsageTotals;
    /** Estimated dollars of the model calls whose price is known. */
    usd: number;
    /** Model calls left out of `usd` because the price of their model is not known. */
    unpriced: number;
    /** True when only the last model call of the message is known, so the real numbers are higher. */
    partial?: boolean;
}

export interface ChatCost {
    usd: number;
    usage: UsageTotals;
    unpriced: number;
    /** The models used, most used first. */
    models: string[];
    partial: boolean;
}

/** The setting for the most one message may cost before the agent is paused. */
export const MESSAGE_BUDGET_PREFERENCE = 'locker.agent.messageBudget';
export const DEFAULT_MESSAGE_BUDGET_USD = 1;

/**
 * Whether a message has used up its budget. A budget that is not a positive number means there is no limit.
 * Calls without a known price cannot count towards it.
 */
export function budgetReached(cost: MessageCost, budgetUsd: unknown): boolean {
    return typeof budgetUsd === 'number' && Number.isFinite(budgetUsd) && budgetUsd > 0 && cost.usd >= budgetUsd;
}

/** A budget as the user set it: "$1.00", and with enough digits to tell a limit below one cent from nothing. */
export function formatBudget(budgetUsd: number): string {
    return budgetUsd > 0 && budgetUsd < 0.01 ? `$${Number(budgetUsd.toFixed(4))}` : formatUsd(budgetUsd);
}

/** Looks up the price of a model. `undefined` when it is not known. */
export type PriceLookup = (model: string) => ModelPrice | undefined;

/** Prices one message from the token counts of each of its model calls. */
export function priceMessage(model: string | undefined, calls: readonly TokenUsage[], priceOf: PriceLookup): MessageCost {
    const price = model ? priceOf(model) : undefined;
    let usage = EMPTY_USAGE;
    let usd = 0;
    let unpriced = 0;
    for (const call of calls) {
        usage = addUsage(usage, call);
        if (price) {
            usd += estimateRequestCost(call, price);
        } else {
            unpriced++;
        }
    }
    return { model, usage, usd, unpriced };
}

export function sumChatCost(messages: Iterable<MessageCost>): ChatCost {
    let usage = EMPTY_USAGE;
    let usd = 0;
    let unpriced = 0;
    let partial = false;
    const calls = new Map<string, number>();
    for (const message of messages) {
        usage = {
            inputTokens: usage.inputTokens + count(message.usage.inputTokens),
            outputTokens: usage.outputTokens + count(message.usage.outputTokens),
            cacheReadInputTokens: usage.cacheReadInputTokens + count(message.usage.cacheReadInputTokens),
            cacheCreationInputTokens: usage.cacheCreationInputTokens + count(message.usage.cacheCreationInputTokens),
            requests: usage.requests + count(message.usage.requests)
        };
        usd += count(message.usd);
        unpriced += count(message.unpriced);
        partial = partial || !!message.partial;
        if (message.model && count(message.usage.requests) > 0) {
            calls.set(message.model, (calls.get(message.model) ?? 0) + count(message.usage.requests));
        }
    }
    const models = [...calls.entries()].sort((a, b) => b[1] - a[1]).map(([model]) => model);
    return { usd, usage, unpriced, models, partial };
}

/** All the tokens of a chat, whatever their kind. */
export function totalTokens(usage: UsageTotals): number {
    return count(usage.inputTokens) + count(usage.outputTokens) + count(usage.cacheReadInputTokens) + count(usage.cacheCreationInputTokens);
}

/**
 * The cost meter's text: "≈ $0.04 this chat". `undefined` before the chat has used a model.
 * A trailing "+" says that some calls could not be priced, so the real cost is higher.
 */
export function describeChatCost(cost: ChatCost): string | undefined {
    if (cost.usage.requests <= 0) {
        return undefined;
    }
    const priced = cost.usage.requests - cost.unpriced;
    if (priced <= 0) {
        return `${formatTokens(totalTokens(cost.usage))} tokens this chat`;
    }
    const amount = formatUsd(cost.usd);
    if (cost.unpriced > 0 || cost.partial) {
        // Something is not counted, so all that can be said is "this much or more".
        return `\u2248 ${amount.startsWith('<') ? '$0.00' : amount}+ this chat`;
    }
    // "<$0.01" already says that it is not exact.
    return amount.startsWith('<') ? 'under $0.01 this chat' : `\u2248 ${amount} this chat`;
}

/** The lines behind the cost meter, for its tooltip. Plain text, one fact per line. */
export function explainChatCost(cost: ChatCost): string[] {
    const { usage } = cost;
    const lines: string[] = [];
    const priced = usage.requests - cost.unpriced;
    lines.push(priced > 0
        ? `Estimated cost of this chat: ${formatUsd(cost.usd)}${cost.unpriced > 0 || cost.partial ? ' or more' : ''}`
        : 'The price of this model is not known to Locker, so there is no cost estimate.');
    const tokens = [`${formatTokens(usage.inputTokens)} in`, `${formatTokens(usage.outputTokens)} out`];
    if (usage.cacheReadInputTokens > 0) {
        tokens.push(`${formatTokens(usage.cacheReadInputTokens)} read from cache`);
    }
    if (usage.cacheCreationInputTokens > 0) {
        tokens.push(`${formatTokens(usage.cacheCreationInputTokens)} written to cache`);
    }
    lines.push(`Tokens: ${tokens.join(', ')}`);
    lines.push(`Model calls: ${usage.requests}${cost.models.length > 0 ? ` (${cost.models.join(', ')})` : ''}`);
    if (priced > 0 && cost.unpriced > 0) {
        lines.push(`${cost.unpriced} of the calls used a model without a known price and are not counted.`);
    }
    if (cost.partial) {
        lines.push('Part of this chat is from before Locker kept its own numbers, so it is only partly counted.');
    }
    if (priced > 0) {
        const source = cost.models.length > 0 && cost.models.every(model => model.startsWith('openrouter/'))
            ? 'the prices OpenRouter lists'
            : `list prices (checked ${PRICES_CHECKED_ON})`;
        lines.push(`An estimate from ${source}. What your provider bills is what counts.`);
    }
    return lines;
}

/** OpenRouter lists a price per million input and output tokens for each model. Cached tokens count as input. */
export function openRouterPrice(model: { inputPrice?: number; outputPrice?: number }): ModelPrice | undefined {
    if (!isAmount(model.inputPrice) || !isAmount(model.outputPrice)) {
        return undefined;
    }
    return { input: model.inputPrice, output: model.outputPrice };
}

/** Reads back a `MessageCost` that was saved earlier. `undefined` when it is not one. */
export function readMessageCost(value: unknown): MessageCost | undefined {
    if (!value || typeof value !== 'object') {
        return undefined;
    }
    const record = value as Record<string, unknown>;
    const usage = record.usage;
    if (!usage || typeof usage !== 'object') {
        return undefined;
    }
    const counts = usage as Record<string, unknown>;
    return {
        model: typeof record.model === 'string' ? record.model : undefined,
        usage: {
            inputTokens: count(counts.inputTokens),
            outputTokens: count(counts.outputTokens),
            cacheReadInputTokens: count(counts.cacheReadInputTokens),
            cacheCreationInputTokens: count(counts.cacheCreationInputTokens),
            requests: count(counts.requests)
        },
        usd: count(record.usd),
        unpriced: count(record.unpriced),
        partial: record.partial === true ? true : undefined
    };
}

function isAmount(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function count(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}
