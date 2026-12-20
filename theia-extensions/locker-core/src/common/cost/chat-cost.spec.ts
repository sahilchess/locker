/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    budgetReached, formatBudget, describeChatCost, explainChatCost, MessageCost, openRouterPrice, priceMessage, readMessageCost, sumChatCost, totalTokens
} from './chat-cost.js';
import { ModelPrice } from './prices.js';

const CHEAP: ModelPrice = { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 };
const priceOf = (model: string): ModelPrice | undefined => model === 'test/cheap' ? CHEAP : undefined;

describe('priceMessage', () => {
    it('adds up every model call of a message', () => {
        const cost = priceMessage('test/cheap', [
            { inputTokens: 1_000_000, outputTokens: 100_000 },
            { inputTokens: 500_000, outputTokens: 0, cacheReadInputTokens: 1_000_000, cacheCreationInputTokens: 200_000 }
        ], priceOf);
        assert.equal(cost.usage.requests, 2);
        assert.equal(cost.usage.inputTokens, 1_500_000);
        assert.equal(cost.usage.cacheReadInputTokens, 1_000_000);
        assert.equal(cost.unpriced, 0);
        // 1 + 0.5 for the first call, 0.5 + 0.1 + 0.25 for the second.
        assert.ok(Math.abs(cost.usd - 2.35) < 1e-9, String(cost.usd));
    });

    it('counts the calls of a model without a known price instead of guessing', () => {
        const cost = priceMessage('test/unknown', [{ inputTokens: 1000, outputTokens: 10 }, { inputTokens: 2000, outputTokens: 20 }], priceOf);
        assert.equal(cost.usd, 0);
        assert.equal(cost.unpriced, 2);
        assert.equal(cost.usage.inputTokens, 3000);
    });

    it('handles a message that has not called a model yet, and one without a model name', () => {
        assert.deepEqual(priceMessage('test/cheap', [], priceOf).usage.requests, 0);
        assert.equal(priceMessage(undefined, [{ inputTokens: 5, outputTokens: 5 }], priceOf).unpriced, 1);
    });
});

describe('sumChatCost', () => {
    const first = priceMessage('test/cheap', [{ inputTokens: 1_000_000, outputTokens: 0 }], priceOf);
    const second = priceMessage('test/unknown', [{ inputTokens: 10, outputTokens: 10 }, { inputTokens: 10, outputTokens: 10 }], priceOf);

    it('sums messages and lists the models by how much they were used', () => {
        const chat = sumChatCost([first, second]);
        assert.equal(chat.usd, 1);
        assert.equal(chat.usage.requests, 3);
        assert.equal(chat.unpriced, 2);
        assert.deepEqual(chat.models, ['test/unknown', 'test/cheap']);
        assert.equal(chat.partial, false);
    });

    it('is empty for an empty chat and survives broken numbers', () => {
        assert.equal(sumChatCost([]).usage.requests, 0);
        const broken = { model: 'x', usage: { inputTokens: NaN, outputTokens: -5, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, requests: 1 }, usd: NaN, unpriced: 0 };
        const chat = sumChatCost([broken as MessageCost]);
        assert.equal(chat.usd, 0);
        assert.equal(totalTokens(chat.usage), 0);
    });

    it('remembers that a message is only partly counted', () => {
        assert.equal(sumChatCost([first, { ...second, partial: true }]).partial, true);
    });
});

describe('describeChatCost', () => {
    const chat = (messages: MessageCost[]): string | undefined => describeChatCost(sumChatCost(messages));

    it('says nothing before the first model call', () => {
        assert.equal(chat([]), undefined);
    });

    it('shows dollars with the "about" sign', () => {
        assert.equal(chat([priceMessage('test/cheap', [{ inputTokens: 40_000, outputTokens: 0 }], priceOf)]), '\u2248 $0.04 this chat');
    });

    it('does not show a cost that is real as $0.00', () => {
        assert.equal(chat([priceMessage('test/cheap', [{ inputTokens: 100, outputTokens: 10 }], priceOf)]), 'under $0.01 this chat');
    });

    it('marks a total that leaves calls out', () => {
        assert.equal(chat([
            priceMessage('test/cheap', [{ inputTokens: 40_000, outputTokens: 0 }], priceOf),
            priceMessage('test/unknown', [{ inputTokens: 40_000, outputTokens: 0 }], priceOf)
        ]), '\u2248 $0.04+ this chat');
    });

    it('does not call a total "under" when calls are left out of it', () => {
        assert.equal(chat([
            priceMessage('test/cheap', [{ inputTokens: 100, outputTokens: 10 }], priceOf),
            priceMessage('test/unknown', [{ inputTokens: 40_000, outputTokens: 0 }], priceOf)
        ]), '\u2248 $0.00+ this chat');
        assert.equal(chat([{ ...priceMessage('test/cheap', [{ inputTokens: 100, outputTokens: 10 }], priceOf), partial: true }]), '\u2248 $0.00+ this chat');
    });

    it('falls back to tokens when no call could be priced', () => {
        assert.equal(chat([priceMessage('test/unknown', [{ inputTokens: 12_000, outputTokens: 400 }], priceOf)]), '12k tokens this chat');
    });
});

describe('explainChatCost', () => {
    it('labels the number as an estimate and gives the token counts', () => {
        const lines = explainChatCost(sumChatCost([
            priceMessage('test/cheap', [{ inputTokens: 40_000, outputTokens: 2000, cacheReadInputTokens: 8000 }], priceOf)
        ]));
        assert.match(lines[0], /^Estimated cost of this chat: \$0\.05$/);
        assert.ok(lines.some(line => line === 'Tokens: 40k in, 2k out, 8k read from cache'), lines.join('\n'));
        assert.ok(lines.some(line => line === 'Model calls: 1 (test/cheap)'));
        assert.ok(lines.some(line => /estimate from list prices/i.test(line) && /provider bills/.test(line)));
    });

    it('names OpenRouter as the source of its prices', () => {
        const lookup = (): ModelPrice => CHEAP;
        const lines = explainChatCost(sumChatCost([priceMessage('openrouter/vendor/model', [{ inputTokens: 10, outputTokens: 10 }], lookup)]));
        assert.ok(lines.some(line => line === 'An estimate from the prices OpenRouter lists. What your provider bills is what counts.'), lines.join('\n'));
    });

    it('says so when there is no price', () => {
        const lines = explainChatCost(sumChatCost([priceMessage('test/unknown', [{ inputTokens: 10, outputTokens: 10 }], priceOf)]));
        assert.match(lines[0], /not known to Locker/);
        assert.ok(!lines.some(line => /list prices/.test(line)));
    });

    it('says how many calls were left out', () => {
        const lines = explainChatCost(sumChatCost([
            priceMessage('test/cheap', [{ inputTokens: 10, outputTokens: 10 }], priceOf),
            priceMessage('test/unknown', [{ inputTokens: 10, outputTokens: 10 }], priceOf)
        ]));
        assert.match(lines[0], /or more$/);
        assert.ok(lines.some(line => line.startsWith('1 of the calls')));
    });
});

describe('openRouterPrice', () => {
    it('takes the two prices OpenRouter lists', () => {
        assert.deepEqual(openRouterPrice({ inputPrice: 2, outputPrice: 10 }), { input: 2, output: 10 });
        assert.deepEqual(openRouterPrice({ inputPrice: 0, outputPrice: 0 }), { input: 0, output: 0 });
    });

    it('has no price for a router whose price varies', () => {
        assert.equal(openRouterPrice({ inputPrice: undefined, outputPrice: 10 }), undefined);
        assert.equal(openRouterPrice({}), undefined);
    });
});

describe('readMessageCost', () => {
    it('reads back what was saved', () => {
        const saved = priceMessage('test/cheap', [{ inputTokens: 1000, outputTokens: 10, cacheReadInputTokens: 5 }], priceOf);
        const read = readMessageCost(JSON.parse(JSON.stringify(saved)));
        assert.deepEqual(read, { ...saved, partial: undefined });
    });

    it('refuses what is not a saved cost and cleans up odd numbers', () => {
        assert.equal(readMessageCost(undefined), undefined);
        assert.equal(readMessageCost('nope'), undefined);
        assert.equal(readMessageCost({ usd: 3 }), undefined);
        const read = readMessageCost({ model: 7, usd: 'lots', unpriced: -1, usage: { inputTokens: '5', requests: 2 } });
        assert.deepEqual(read, {
            model: undefined,
            usage: { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, requests: 2 },
            usd: 0,
            unpriced: 0,
            partial: undefined
        });
    });
});

describe('budgetReached', () => {
    const dollar = priceMessage('test/cheap', [{ inputTokens: 1_000_000, outputTokens: 0 }], priceOf);

    it('is reached at the budget and above it', () => {
        assert.equal(budgetReached(dollar, 1), true);
        assert.equal(budgetReached(dollar, 0.5), true);
        assert.equal(budgetReached(dollar, 1.01), false);
    });

    it('has no limit when the setting is 0 or not a number', () => {
        assert.equal(budgetReached(dollar, 0), false);
        assert.equal(budgetReached(dollar, -1), false);
        assert.equal(budgetReached(dollar, undefined), false);
        assert.equal(budgetReached(dollar, '1'), false);
        assert.equal(budgetReached(dollar, NaN), false);
    });

    it('cannot count calls whose price is not known', () => {
        const unknown = priceMessage('test/unknown', [{ inputTokens: 50_000_000, outputTokens: 0 }], priceOf);
        assert.equal(budgetReached(unknown, 1), false);
    });

    it('names the limit the way the user set it', () => {
        assert.equal(formatBudget(1), '$1.00');
        assert.equal(formatBudget(0.25), '$0.25');
        assert.equal(formatBudget(0.005), '$0.005');
        assert.equal(formatBudget(0.0004), '$0.0004');
    });
});
