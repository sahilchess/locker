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
import { builtinPrice, builtinPriceIds, ModelPrice, PRICES_CHECKED_ON } from './prices.js';

/** A day on which no announced price change has happened yet: the day the table was checked. */
const CHECKED = new Date(`${PRICES_CHECKED_ON}T12:00:00Z`);

/** Passes when `id` gets the very price of the table entry `entry`. Two missing prices do not count as the same. */
function assertPricedLike(id: string, entry: string, on?: Date): void {
    const expected = builtinPrice(entry, on);
    assert.ok(expected, `${entry} has a price`);
    assert.equal(builtinPrice(id, on), expected, id);
}

test('the date the table was checked is a real day', () => {
    assert.match(PRICES_CHECKED_ON, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(CHECKED.toISOString().slice(0, 10), PRICES_CHECKED_ON);
});

test('knows the current models of the three first-party providers', () => {
    assert.deepEqual(builtinPrice('anthropic/claude-fable-5-2'), { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 });
    assert.deepEqual(builtinPrice('anthropic/claude-opus-5-5'), { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 });
    assert.deepEqual(builtinPrice('anthropic/claude-sonnet-5-5'), { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 });
    assert.deepEqual(builtinPrice('anthropic/claude-haiku-4-5'), { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 });
    assert.deepEqual(builtinPrice('openai/gpt-5.4-mini'), { input: 0.75, output: 4.5, cacheRead: 0.075 });
    assert.deepEqual(builtinPrice('openai/gpt-5.2-pro'), { input: 21, output: 168 }, 'no cached-input price is listed for the Pro models');
    assert.deepEqual(builtinPrice('google/gemini-4-carbon'), { input: 4, output: 20, cacheRead: 0.2 });
    assert.deepEqual(builtinPrice('google/gemini-2.5-flash-lite'), { input: 0.1, output: 0.4, cacheRead: 0.01 });
});

test('carries the higher prices some models charge for a long prompt', () => {
    assert.deepEqual(builtinPrice('anthropic/claude-haiku-5-5'), {
        input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125,
        longContext: { aboveInputTokens: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }
    });
    assert.deepEqual(builtinPrice('openai/gpt-6.3-astra'), {
        input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10,
        longContext: { aboveInputTokens: 272_000, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }
    });
    assert.deepEqual(builtinPrice('google/gemini-3.1-pro-preview'), {
        input: 2, output: 12, cacheRead: 0.2,
        longContext: { aboveInputTokens: 200_000, input: 4, output: 18, cacheRead: 0.4 }
    });
    assert.equal(builtinPrice('anthropic/claude-opus-5-5')?.longContext, undefined, 'the other Claude models cost the same at any prompt length');
});

test('ignores case and surrounding blanks in the id', () => {
    assertPricedLike('Anthropic/Claude-Haiku-5-5', 'anthropic/claude-haiku-5-5');
    assertPricedLike('  ANTHROPIC/CLAUDE-HAIKU-5-5\n', 'anthropic/claude-haiku-5-5');
    assertPricedLike('OpenAI/GPT-6.2-Sol', 'openai/gpt-6.2-sol');
    assertPricedLike('Google/Gemini-Helium', 'google/gemini-helium');
});

test('a dated snapshot or a -latest alias costs what the model it names costs', () => {
    assertPricedLike('anthropic/claude-haiku-5-5-20261001', 'anthropic/claude-haiku-5-5');
    assertPricedLike('anthropic/claude-haiku-4-5-20251001', 'anthropic/claude-haiku-4-5');
    assertPricedLike('anthropic/claude-opus-4-5-20251101', 'anthropic/claude-opus-4-5');
    assertPricedLike('anthropic/claude-sonnet-5-5-latest', 'anthropic/claude-sonnet-5-5');
    assertPricedLike('openai/gpt-5.4-2026-03-05', 'openai/gpt-5.4');
    assertPricedLike('OpenAI/GPT-5.4-Mini-2026-03-17', 'openai/gpt-5.4-mini');
    for (const id of builtinPriceIds()) {
        assertPricedLike(`${id}-20990101`, id, CHECKED);
        assertPricedLike(`${id}-2099-01-01`, id, CHECKED);
        assertPricedLike(`${id}-latest`, id, CHECKED);
    }
});

test('the most specific entry wins: a model is never priced as its shorter-named sibling', () => {
    assert.equal(builtinPrice('anthropic/claude-opus-5-5')?.input, 4);
    assert.equal(builtinPrice('anthropic/claude-opus-5')?.input, 5);
    assert.equal(builtinPrice('anthropic/claude-opus-5-5-20260922')?.input, 4);
    assert.equal(builtinPrice('anthropic/claude-opus-5-20260724')?.input, 5);
    assert.equal(builtinPrice('anthropic/claude-fable-5-2')?.input, 8);
    assert.equal(builtinPrice('anthropic/claude-fable-5')?.input, 10);
    assert.equal(builtinPrice('openai/gpt-5.4-mini')?.input, 0.75);
    assert.equal(builtinPrice('openai/gpt-5.4-pro')?.input, 30);
    assert.equal(builtinPrice('openai/gpt-5.4')?.input, 2.5);
    assert.equal(builtinPrice('google/gemini-3.1-flash-lite')?.input, 0.25);
    assert.equal(builtinPrice('google/gemini-3.1-pro-preview-customtools')?.input, 2);
});

test('a variant that is not in the table has no price rather than its base model\'s price', () => {
    for (const id of [
        'anthropic/claude-opus-5-6',            // a version that does not exist (yet)
        'anthropic/claude-opus-55',
        'anthropic/claude-opus-5-5-fast',
        'anthropic/claude-opus-5-5-2026',       // not a whole date
        'anthropic/claude-opus-4-1-20250805',   // retired
        'anthropic/claude-sonnet-4-5-20250929', // retired
        'openai/gpt-6.3-astra-healthcare',
        'openai/gpt-5.5-cyber-preview',
        'openai/gpt-5.1-chat-latest',
        'google/gemini-3.8-flash-tts',
        'google/gemini-3.1-flash-lite-image',
        'google/gemini-flash-latest'
    ]) {
        assert.equal(builtinPrice(id), undefined, id);
    }
});

test('unknown models and other providers have no built-in price', () => {
    for (const id of [
        '',
        'anthropic/',
        'claude-opus-5-5',                       // no provider
        '/claude-opus-5-5',
        'ollama/llama3',
        'azure/gpt-5.4',
        'anthropic/claude-opus-5-5/extra',
        'constructor',
        '__proto__/claude-opus-5-5',
        'openrouter/auto',
        'openrouter/anthropic/claude-haiku-5-5', // the same model through OpenRouter is priced by OpenRouter
        'openrouter/anthropic/claude-sonnet-5.5',
        'openrouter/openai/gpt-5.4-2026-03-05',
        'OpenRouter/google/gemini-4-carbon'
    ]) {
        assert.equal(builtinPrice(id), undefined, JSON.stringify(id));
    }
});

test('an announced price change applies from its first day', () => {
    const before = { input: 0.75, output: 3.75, cacheRead: 0.075 };
    const after = { input: 1.5, output: 7.5, cacheRead: 0.15 };
    for (const id of ['google/gemini-3.8-flash', 'google/gemini-3.6-flash']) {
        assert.deepEqual(builtinPrice(id, CHECKED), before);
        assert.deepEqual(builtinPrice(id, new Date('2026-12-31T23:59:59Z')), before);
        assert.deepEqual(builtinPrice(id, new Date('2027-01-01T00:00:00Z')), after);
        assert.deepEqual(builtinPrice(id, new Date('2028-06-01T00:00:00Z')), after);
        assert.deepEqual(builtinPrice(`${id}-latest`, new Date('2027-01-01T00:00:00Z')), after);
        assert.deepEqual(builtinPrice(id, new Date(NaN)), before, 'an invalid date keeps the checked price');
        const today = builtinPrice(id);
        assert.ok(today === builtinPrice(id, CHECKED) || today === builtinPrice(id, new Date('2028-06-01T00:00:00Z')), 'without a date it is today\'s price');
    }
    assert.deepEqual(builtinPrice('google/gemini-4-carbon', new Date('2028-06-01T00:00:00Z')), { input: 4, output: 20, cacheRead: 0.2 }, 'other models keep their price');
});

test('the table cannot be changed through a price it hands out', () => {
    const price = builtinPrice('anthropic/claude-haiku-5-5')!;
    assert.throws(() => { price.input = 0; }, TypeError);
    assert.throws(() => { price.longContext!.input = 0; }, TypeError);
    assert.equal(builtinPrice('anthropic/claude-haiku-5-5')?.input, 0.1);
    const ids = builtinPriceIds();
    ids.length = 0;
    assert.ok(builtinPriceIds().length > 0);
});

test('every entry is a plausible price', () => {
    const ids = builtinPriceIds();
    assert.equal(new Set(ids).size, ids.length);
    const positive = (value: number, what: string): void => assert.ok(Number.isFinite(value) && value > 0, `${what} is ${value}`);
    /** Cache reads are a discount and cache writes a surcharge, in every tier. */
    const checkTier = (tier: Pick<ModelPrice, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>, what: string): void => {
        positive(tier.input, `${what} input`);
        positive(tier.output, `${what} output`);
        assert.ok(tier.output > tier.input, `${what}: output costs more than input`);
        if (tier.cacheRead !== undefined) {
            positive(tier.cacheRead, `${what} cacheRead`);
            assert.ok(tier.cacheRead < tier.input, `${what}: a cache read is cheaper than input`);
        }
        if (tier.cacheWrite !== undefined) {
            assert.ok(tier.cacheWrite >= tier.input && tier.cacheWrite <= 2 * tier.input, `${what}: a cache write costs a little more than input`);
        }
    };
    for (const id of ids) {
        assert.match(id, /^(anthropic|openai|google)\/[a-z0-9][a-z0-9.-]*$/, id);
        for (const day of [CHECKED, new Date('2099-01-01T00:00:00Z')]) {
            const price = builtinPrice(id, day);
            assert.ok(price, id);
            checkTier(price, id);
            const long = price.longContext;
            if (long) {
                checkTier(long, `${id} longContext`);
                assert.ok(Number.isInteger(long.aboveInputTokens) && long.aboveInputTokens >= 100_000, `${id} threshold`);
                assert.ok(long.input > price.input && long.output > price.output, `${id}: a long prompt costs more`);
                assert.equal(long.cacheRead === undefined, price.cacheRead === undefined, `${id}: both tiers price cache reads, or neither`);
                assert.equal(long.cacheWrite === undefined, price.cacheWrite === undefined, `${id}: both tiers price cache writes, or neither`);
            }
        }
    }
    for (const provider of ['anthropic', 'openai', 'google']) {
        assert.ok(ids.some(id => id.startsWith(`${provider}/`)), provider);
    }
    assert.ok(ids.filter(id => id.startsWith('anthropic/')).every(id => builtinPrice(id)?.cacheWrite !== undefined), 'every Claude model lists a cache write price');
});
