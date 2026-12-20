/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addUsage, EMPTY_USAGE, estimateRequestCost, formatTokens, formatUsd, TokenUsage, UsageTotals } from './cost.js';
import { builtinPrice, ModelPrice } from './prices.js';

/** Costs come out of floating-point sums, so "equal" means equal to a millionth of a cent. */
function assertUsd(actual: number, expected: number, message: string = 'cost'): void {
    assert.ok(Math.abs(actual - expected) < 1e-8, `${message}: expected ${expected}, got ${actual}`);
}

/** Claude Opus 5.5 on the day the table was checked. */
const OPUS: ModelPrice = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 };
/** A made-up model that costs more above 100,000 prompt tokens. */
const TIERED: ModelPrice = {
    input: 1, output: 10, cacheRead: 0.1, cacheWrite: 1.25,
    longContext: { aboveInputTokens: 100_000, input: 2, output: 15, cacheRead: 0.2, cacheWrite: 2.5 }
};

test('input and output tokens are charged per million', () => {
    assertUsd(estimateRequestCost({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, { input: 2, output: 10 }), 12);
    assertUsd(estimateRequestCost({ inputTokens: 1, outputTokens: 0 }, { input: 2, output: 10 }), 0.000002);
    assert.equal(estimateRequestCost({ inputTokens: 0, outputTokens: 0 }, OPUS), 0);
    // The worked example on Anthropic's pricing page: 50,000 in and 15,000 out on Claude Opus 5.5 is $0.20 + $0.30.
    assertUsd(estimateRequestCost({ inputTokens: 50_000, outputTokens: 15_000 }, OPUS), 0.50);
});

test('cache reads and cache writes are charged at their own prices, next to the fresh input', () => {
    // The same example with 40,000 of the input read from the cache: $0.04 + $0.008 + $0.30.
    const cached: TokenUsage = { inputTokens: 10_000, cacheReadInputTokens: 40_000, outputTokens: 15_000 };
    assertUsd(estimateRequestCost(cached, OPUS), 0.348);
    // Writing 5,000 more tokens to the cache adds 5,000 x $5 per million.
    assertUsd(estimateRequestCost({ ...cached, cacheCreationInputTokens: 5_000 }, OPUS), 0.373);
    // `inputTokens` is only the uncached part: the cached tokens are not in it a second time.
    assertUsd(estimateRequestCost({ inputTokens: 0, cacheReadInputTokens: 1_000_000, outputTokens: 0 }, OPUS), 0.2);
    assertUsd(estimateRequestCost({ inputTokens: 0, cacheCreationInputTokens: 1_000_000, outputTokens: 0 }, OPUS), 5);
});

test('cached tokens cost the input price when the model lists no cache price', () => {
    const usage: TokenUsage = { inputTokens: 1_000, cacheReadInputTokens: 2_000, cacheCreationInputTokens: 3_000, outputTokens: 0 };
    assertUsd(estimateRequestCost(usage, { input: 2, output: 10 }), 6_000 * 2 / 1e6);
    assertUsd(estimateRequestCost(usage, { input: 2, output: 10, cacheRead: 0.2 }), (1_000 * 2 + 2_000 * 0.2 + 3_000 * 2) / 1e6, 'only the read is discounted');
    assertUsd(estimateRequestCost(usage, { input: 2, output: 10, cacheWrite: 2.5 }), (1_000 * 2 + 2_000 * 2 + 3_000 * 2.5) / 1e6, 'only the write is surcharged');
    assertUsd(estimateRequestCost(usage, { input: 2, output: 10, cacheRead: 0 }), (1_000 * 2 + 3_000 * 2) / 1e6, 'a price of 0 is a price, not a missing one');
});

test('long-context prices take over for the whole round trip once its prompt passes the size', () => {
    assertUsd(estimateRequestCost({ inputTokens: 100_000, outputTokens: 1_000 }, TIERED), (100_000 * 1 + 1_000 * 10) / 1e6, 'at the size itself');
    assertUsd(estimateRequestCost({ inputTokens: 100_001, outputTokens: 1_000 }, TIERED), (100_001 * 2 + 1_000 * 15) / 1e6, 'one token past it');
    // The prompt size counts cache reads and writes too, and then every kind of token gets the higher price.
    const mostlyCached: TokenUsage = { inputTokens: 1_000, cacheReadInputTokens: 99_000, cacheCreationInputTokens: 1, outputTokens: 2_000 };
    assertUsd(estimateRequestCost(mostlyCached, TIERED), (1_000 * 2 + 99_000 * 0.2 + 1 * 2.5 + 2_000 * 15) / 1e6);
    assertUsd(estimateRequestCost({ ...mostlyCached, cacheCreationInputTokens: 0 }, TIERED), (1_000 * 1 + 99_000 * 0.1 + 2_000 * 10) / 1e6, 'exactly 100,000 again');
    // Output never counts towards the size.
    assertUsd(estimateRequestCost({ inputTokens: 50_000, outputTokens: 500_000 }, TIERED), (50_000 * 1 + 500_000 * 10) / 1e6);
});

test('a long-context tier without cache prices falls back to its own input price', () => {
    const price: ModelPrice = { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 1.25, longContext: { aboveInputTokens: 10, input: 3, output: 4 } };
    const usage: TokenUsage = { inputTokens: 5, cacheReadInputTokens: 10, cacheCreationInputTokens: 5, outputTokens: 1 };
    assertUsd(estimateRequestCost(usage, price), (20 * 3 + 1 * 4) / 1e6);
});

test('long context is decided for each round trip, not on the running total', () => {
    const half: TokenUsage = { inputTokens: 60_000, outputTokens: 0 };
    assertUsd(estimateRequestCost(half, TIERED) + estimateRequestCost(half, TIERED), 0.12);
    assertUsd(estimateRequestCost({ inputTokens: 120_000, outputTokens: 0 }, TIERED), 0.24);
});

test('prices a round trip with entries of the built-in table', () => {
    const haiku = builtinPrice('anthropic/claude-haiku-5-5');
    assert.ok(haiku);
    // 90,000 prompt tokens, most of them cached: the low prices.
    assertUsd(estimateRequestCost({ inputTokens: 10_000, cacheReadInputTokens: 80_000, outputTokens: 1_000 }, haiku), (10_000 * 0.1 + 80_000 * 0.01 + 1_000 * 0.5) / 1e6);
    // 120,000 prompt tokens: "a request over the threshold pays the higher prices even when part of its prompt is a cache hit".
    assertUsd(estimateRequestCost({ inputTokens: 10_000, cacheReadInputTokens: 110_000, outputTokens: 1_000 }, haiku), (10_000 * 0.5 + 110_000 * 0.05 + 1_000 * 2.5) / 1e6);
    const astra = builtinPrice('openai/gpt-6.3-astra');
    assert.ok(astra);
    assertUsd(estimateRequestCost({ inputTokens: 272_000, outputTokens: 10_000 }, astra), (272_000 * 8 + 10_000 * 40) / 1e6);
    assertUsd(estimateRequestCost({ inputTokens: 272_001, outputTokens: 10_000 }, astra), (272_001 * 16 + 10_000 * 60) / 1e6);
    const pro = builtinPrice('openai/gpt-5.5-pro');
    assert.ok(pro);
    assertUsd(estimateRequestCost({ inputTokens: 1_000, cacheReadInputTokens: 9_000, outputTokens: 0 }, pro), 10_000 * 30 / 1e6, 'no cached-input price: all of it is input');
});

test('missing, negative and non-finite counts count as 0', () => {
    const base = estimateRequestCost({ inputTokens: 1_000, outputTokens: 500 }, OPUS);
    assertUsd(base, (1_000 * 4 + 500 * 20) / 1e6);
    for (const odd of [undefined, NaN, -1, -Infinity, Infinity, '2000', {}]) {
        const usage = { inputTokens: 1_000, outputTokens: 500, cacheReadInputTokens: odd, cacheCreationInputTokens: odd } as unknown as TokenUsage;
        assert.equal(estimateRequestCost(usage, OPUS), base, `cache counts of ${String(odd)}`);
        const allOdd = { inputTokens: odd, outputTokens: odd, cacheReadInputTokens: odd, cacheCreationInputTokens: odd } as unknown as TokenUsage;
        assert.equal(estimateRequestCost(allOdd, OPUS), 0, `every count ${String(odd)}`);
        assert.equal(estimateRequestCost(allOdd, TIERED), 0, `every count ${String(odd)}, tiered`);
    }
    // What JSON makes of NaN, and a provider that sends nothing at all.
    assert.equal(estimateRequestCost(JSON.parse('{"inputTokens":null,"outputTokens":null}'), OPUS), 0);
    assert.equal(estimateRequestCost({} as TokenUsage, OPUS), 0);
});

test('a broken price never turns the estimate into NaN or a negative number', () => {
    const usage: TokenUsage = { inputTokens: 1_000_000, outputTokens: 1_000_000, cacheReadInputTokens: 1_000_000, cacheCreationInputTokens: 1_000_000 };
    assert.equal(estimateRequestCost(usage, { input: NaN, output: -5 }), 0);
    assert.equal(estimateRequestCost(usage, {} as ModelPrice), 0);
    assertUsd(estimateRequestCost(usage, { input: 2, output: 10, cacheRead: NaN, cacheWrite: -1 }), 2 + 10 + 2 + 2, 'a broken cache price is a missing one');
    assertUsd(estimateRequestCost(usage, { input: 2, output: Infinity }), 2 + 2 + 2);
    const noSize = { input: 2, output: 10, longContext: { aboveInputTokens: NaN, input: 4, output: 20 } };
    assertUsd(estimateRequestCost(usage, noSize), 2 + 10 + 2 + 2, 'a tier without a size never applies');
    for (const price of [OPUS, TIERED, { input: -1, output: NaN, cacheRead: Infinity, cacheWrite: NaN, longContext: { aboveInputTokens: -1, input: NaN, output: -3 } }]) {
        for (const tokens of [0, 1, 99_999, 100_000, 100_001, 1e12, Number.MAX_SAFE_INTEGER]) {
            const cost = estimateRequestCost({ inputTokens: tokens, outputTokens: tokens, cacheReadInputTokens: tokens, cacheCreationInputTokens: tokens }, price);
            assert.ok(Number.isFinite(cost) && cost >= 0, `${tokens} tokens cost ${cost}`);
        }
    }
});

test('totals start empty and grow by one round trip at a time', () => {
    assert.deepEqual(EMPTY_USAGE, { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, requests: 0 });
    const first = addUsage(EMPTY_USAGE, { inputTokens: 1_200, outputTokens: 300, cacheCreationInputTokens: 5_000 });
    assert.deepEqual(first, { inputTokens: 1_200, outputTokens: 300, cacheReadInputTokens: 0, cacheCreationInputTokens: 5_000, requests: 1 });
    const second = addUsage(first, { inputTokens: 40, outputTokens: 700, cacheReadInputTokens: 5_000, cacheCreationInputTokens: 1_500 });
    assert.deepEqual(second, { inputTokens: 1_240, outputTokens: 1_000, cacheReadInputTokens: 5_000, cacheCreationInputTokens: 6_500, requests: 2 });
});

test('adding a round trip leaves the totals it started from alone', () => {
    const before: UsageTotals = { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4, requests: 5 };
    const after = addUsage(before, { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 });
    assert.notEqual(after, before);
    assert.deepEqual(before, { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4, requests: 5 });
    assert.deepEqual(after, { inputTokens: 11, outputTokens: 22, cacheReadInputTokens: 33, cacheCreationInputTokens: 44, requests: 6 });
    // The shared starting point cannot be changed by accident either.
    assert.ok(Object.isFrozen(EMPTY_USAGE));
    assert.throws(() => { EMPTY_USAGE.requests = 1; }, TypeError);
    assert.equal(EMPTY_USAGE.requests, 0);
});

test('a round trip with missing or broken counts is still a round trip', () => {
    const odd = { inputTokens: NaN, outputTokens: -3, cacheReadInputTokens: Infinity } as TokenUsage;
    assert.deepEqual(addUsage(EMPTY_USAGE, odd), { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, requests: 1 });
    assert.deepEqual(addUsage(EMPTY_USAGE, {} as TokenUsage), { ...EMPTY_USAGE, requests: 1 });
    // Totals that were stored and read back broken are repaired rather than spread.
    const stored = JSON.parse('{"inputTokens":null,"outputTokens":7,"requests":2}') as UsageTotals;
    assert.deepEqual(addUsage(stored, { inputTokens: 1, outputTokens: 1 }), { inputTokens: 1, outputTokens: 8, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, requests: 3 });
});

test('formats dollars for a status line', () => {
    assert.equal(formatUsd(0), '$0.00');
    assert.equal(formatUsd(0.004), '<$0.01');
    assert.equal(formatUsd(0.042), '$0.04');
    assert.equal(formatUsd(1.234), '$1.23');
    assert.equal(formatUsd(12.3), '$12.30');
    assert.equal(formatUsd(1234.5), '$1,235');
});

test('a real cost never reads as $0.00, and cents stop at a thousand dollars', () => {
    assert.equal(formatUsd(1e-12), '<$0.01');
    assert.equal(formatUsd(0.0049), '<$0.01');
    assert.equal(formatUsd(0.005), '$0.01');
    assert.equal(formatUsd(0.01), '$0.01');
    assert.equal(formatUsd(0.1 + 0.2), '$0.30');
    assert.equal(formatUsd(0.999), '$1.00');
    assert.equal(formatUsd(99.5), '$99.50');
    assert.equal(formatUsd(999.99), '$999.99');
    assert.equal(formatUsd(999.996), '$1,000');
    assert.equal(formatUsd(1000), '$1,000');
    assert.equal(formatUsd(1_234_567.89), '$1,234,568');
    for (const odd of [NaN, -0.5, -Infinity, Infinity]) {
        assert.equal(formatUsd(odd), '$0.00', String(odd));
    }
});

test('formats token counts compactly', () => {
    assert.equal(formatTokens(950), '950');
    assert.equal(formatTokens(1234), '1.2k');
    assert.equal(formatTokens(34567), '35k');
    assert.equal(formatTokens(1234567), '1.2M');
});

test('token counts keep two digits and move to the next unit instead of reading 1000k', () => {
    assert.equal(formatTokens(0), '0');
    assert.equal(formatTokens(999), '999');
    assert.equal(formatTokens(999.6), '1k');
    assert.equal(formatTokens(1000), '1k');
    assert.equal(formatTokens(1049), '1k');
    assert.equal(formatTokens(1051), '1.1k');
    assert.equal(formatTokens(9_949), '9.9k');
    assert.equal(formatTokens(9_950), '10k');
    assert.equal(formatTokens(99_499), '99k');
    assert.equal(formatTokens(999_499), '999k');
    assert.equal(formatTokens(999_500), '1M');
    assert.equal(formatTokens(1_000_000), '1M');
    assert.equal(formatTokens(9_960_000), '10M');
    assert.equal(formatTokens(34_567_890), '35M');
    assert.equal(formatTokens(999_600_000), '1B');
    assert.equal(formatTokens(1_234_567_890), '1.2B');
    for (const odd of [NaN, -5, -Infinity, Infinity]) {
        assert.equal(formatTokens(odd), '0', String(odd));
    }
});
