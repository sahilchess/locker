/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import type { ModelPrice } from './prices.js';

/**
 * One model round trip, as Theia AI reports it. The counts follow Anthropic's convention: `inputTokens`
 * excludes the tokens read from or written to the prompt cache, which are counted on their own.
 */
export interface TokenUsage {
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
}

export interface UsageTotals {
    inputTokens: number;
    outputTokens: number;
    cacheReadInputTokens: number;
    cacheCreationInputTokens: number;
    /** Number of model round trips added. */
    requests: number;
}

/** The totals of a chat that has not called a model yet. Frozen: grow it with `addUsage`. */
export const EMPTY_USAGE: UsageTotals = Object.freeze({
    inputTokens: 0,
    outputTokens: 0,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    requests: 0
});

/** Providers leave counts out and proxies send odd ones: anything that is not a positive, finite number counts as 0. */
function clean(value: number | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/** A price that is missing or not a number falls back: cache prices to the input price, the others to 0. */
function rate(value: number | undefined, fallback: number): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** Adds one round trip to the totals and returns them as a new object. */
export function addUsage(totals: UsageTotals, usage: TokenUsage): UsageTotals {
    return {
        inputTokens: clean(totals.inputTokens) + clean(usage.inputTokens),
        outputTokens: clean(totals.outputTokens) + clean(usage.outputTokens),
        cacheReadInputTokens: clean(totals.cacheReadInputTokens) + clean(usage.cacheReadInputTokens),
        cacheCreationInputTokens: clean(totals.cacheCreationInputTokens) + clean(usage.cacheCreationInputTokens),
        requests: clean(totals.requests) + 1
    };
}

/**
 * Estimated dollars for ONE round trip. Add the results up over a chat rather than pricing its totals: the
 * `longContext` prices depend on the size of each prompt, cached tokens included, and then apply to all of
 * that round trip. Never NaN and never negative.
 */
export function estimateRequestCost(usage: TokenUsage, price: ModelPrice): number {
    const input = clean(usage.inputTokens);
    const cacheRead = clean(usage.cacheReadInputTokens);
    const cacheWrite = clean(usage.cacheCreationInputTokens);
    const output = clean(usage.outputTokens);
    const long = price.longContext;
    const tier = long && input + cacheRead + cacheWrite > long.aboveInputTokens ? long : price;
    const inputRate = rate(tier.input, 0);
    const dollarsPerMillion = input * inputRate
        + cacheRead * rate(tier.cacheRead, inputRate)
        + cacheWrite * rate(tier.cacheWrite, inputRate)
        + output * rate(tier.output, 0);
    return dollarsPerMillion / 1e6;
}

/**
 * `$0.00`, `<$0.01`, `$0.04`, `$1.23`, `$12.30`, and whole dollars from a thousand up: `$1,235`. `<$0.01` is
 * for a cost that is real but would round to nothing. Anything that is not a positive amount reads `$0.00`.
 */
export function formatUsd(usd: number): string {
    const amount = clean(usd);
    const cents = Math.round(amount * 100);
    if (cents === 0) {
        return amount > 0 ? '<$0.01' : '$0.00';
    }
    if (cents >= 100_000) {
        return `$${Math.round(amount).toLocaleString('en-US')}`;
    }
    return `$${(cents / 100).toFixed(2)}`;
}

const TOKEN_UNITS: [number, string][] = [[1e3, 'k'], [1e6, 'M'], [1e9, 'B']];

/** `950`, `1.2k`, `35k`, `1.2M`: one decimal below ten of a unit, none from ten up. */
export function formatTokens(count: number): string {
    const tokens = Math.round(clean(count));
    let text = String(tokens);
    if (tokens < 1000) {
        return text;
    }
    for (const [size, suffix] of TOKEN_UNITS) {
        const value = tokens / size;
        const shown = value < 9.95 ? Math.round(value * 10) / 10 : Math.round(value);
        text = `${shown}${suffix}`;
        // 999,500 rounds to "1000k": only then is the next unit tried, which makes it "1M".
        if (shown < 1000) {
            break;
        }
    }
    return text;
}
