/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/** US dollars per one million tokens. */
export interface ModelPrice {
    input: number;
    output: number;
    /** Tokens read from the prompt cache. When missing, treat as `input`. */
    cacheRead?: number;
    /** Tokens written to the prompt cache. When missing, treat as `input`. */
    cacheWrite?: number;
    /** Some models charge more once one request's input passes a size. */
    longContext?: { aboveInputTokens: number; input: number; output: number; cacheRead?: number; cacheWrite?: number };
}

/** The date the built-in table was checked, 'YYYY-MM-DD'. */
export const PRICES_CHECKED_ON: string = '2026-12-19';

/** OpenAI: "Above 272,000 input tokens, Long rates apply to all input and output tokens in that request." */
const OPENAI_LONG = 272_000;

/**
 * What the three first-party providers charge, keyed by the model id Theia registers. These are the
 * standard prices: batch, fast and priority processing and regional routing cost differently and are not
 * covered. To update, read the three pages again, change the numbers and set `PRICES_CHECKED_ON`.
 */
const PRICES = new Map<string, ModelPrice>([
    // Anthropic. Source: https://platform.claude.com/docs/en/about-claude/pricing ("Model pricing"), read on 2026-12-19.
    // `cacheWrite` is the 5-minute cache write, the only kind Theia asks for. Models that page marks as retired are left out.
    ['anthropic/claude-fable-5-2', { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 }],
    ['anthropic/claude-mythos-5-2', { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 }],
    ['anthropic/claude-fable-5-1', { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 }],
    ['anthropic/claude-mythos-5-1', { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 }],
    ['anthropic/claude-fable-5', { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 }],
    ['anthropic/claude-mythos-5', { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 }],
    ['anthropic/claude-opus-5-5', { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }],
    ['anthropic/claude-opus-5', { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
    ['anthropic/claude-opus-4-8', { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
    ['anthropic/claude-opus-4-7', { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
    ['anthropic/claude-opus-4-6', { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
    // Deprecated: Anthropic retires it on 2027-01-22.
    ['anthropic/claude-opus-4-5', { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 }],
    ['anthropic/claude-sonnet-5-5', { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 }],
    ['anthropic/claude-sonnet-5', { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 }],
    ['anthropic/claude-sonnet-4-6', { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 }],
    // The one Claude model priced by prompt length: "a request whose prompt is over 100,000 tokens pays higher prices",
    // and the prompt length "counts all of its input tokens, including cache reads and cache writes".
    ['anthropic/claude-haiku-5-5', {
        input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125,
        longContext: { aboveInputTokens: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 }
    }],
    ['anthropic/claude-haiku-4-5', { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 }],

    // OpenAI. Source: https://platform.openai.com/docs/pricing, which now redirects to
    // https://developers.openai.com/api/docs/pricing ("Flagship models", Standard), read on 2026-12-19.
    // `cacheRead` is "cached input". `cacheWrite` is the default 30-minute cache write, which only GPT-5.6 and later charge
    // for. The Pro models list no cached-input price. Models OpenAI has deprecated (they shut down in early 2027) are left out.
    ['openai/gpt-6.3-astra', {
        input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }
    }],
    ['openai/gpt-6.2-astra', {
        input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 16, output: 60, cacheRead: 0.8, cacheWrite: 20 }
    }],
    ['openai/gpt-6.2-sol', {
        input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }
    }],
    ['openai/gpt-6.1-sol', {
        input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5 }
    }],
    ['openai/gpt-6.1-terra', {
        input: 1, output: 5, cacheRead: 0.05, cacheWrite: 1.25,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 2, output: 7.5, cacheRead: 0.1, cacheWrite: 2.5 }
    }],
    ['openai/gpt-6-astra', {
        input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 20, output: 75, cacheRead: 2, cacheWrite: 25 }
    }],
    ['openai/gpt-6-sol', {
        input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 4, output: 15, cacheRead: 0.4, cacheWrite: 5 }
    }],
    ['openai/gpt-6-luna', {
        input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 0.2, output: 0.75, cacheRead: 0.02, cacheWrite: 0.25 }
    }],
    ['openai/gpt-5.6-sol', {
        input: 5, output: 30, cacheRead: 0.5, cacheWrite: 6.25,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 10, output: 45, cacheRead: 1, cacheWrite: 12.5 }
    }],
    ['openai/gpt-5.6-terra', {
        input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 4, output: 18, cacheRead: 0.4, cacheWrite: 5 }
    }],
    ['openai/gpt-5.6-luna', {
        input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25,
        longContext: { aboveInputTokens: OPENAI_LONG, input: 0.4, output: 1.8, cacheRead: 0.04, cacheWrite: 0.5 }
    }],
    ['openai/gpt-5.5', { input: 5, output: 30, cacheRead: 0.5, longContext: { aboveInputTokens: OPENAI_LONG, input: 10, output: 45, cacheRead: 1 } }],
    ['openai/gpt-5.5-pro', { input: 30, output: 180, longContext: { aboveInputTokens: OPENAI_LONG, input: 60, output: 270 } }],
    ['openai/gpt-5.4', { input: 2.5, output: 15, cacheRead: 0.25, longContext: { aboveInputTokens: OPENAI_LONG, input: 5, output: 22.5, cacheRead: 0.5 } }],
    ['openai/gpt-5.4-pro', { input: 30, output: 180, longContext: { aboveInputTokens: OPENAI_LONG, input: 60, output: 270 } }],
    ['openai/gpt-5.4-mini', { input: 0.75, output: 4.5, cacheRead: 0.075 }],
    ['openai/gpt-5.2', { input: 1.75, output: 14, cacheRead: 0.175 }],
    ['openai/gpt-5.2-pro', { input: 21, output: 168 }],

    // Google. Source: https://ai.google.dev/gemini-api/docs/pricing, which now redirects to
    // https://aistudio.google.com/docs/pricing (paid tier, Standard, text input), read on 2026-12-19.
    // `cacheRead` is the "context caching price". Cache writes cost the input price today; the caching guide announces
    // 1.25x the input price for the Gemini 4 models from 2027-01-12, without dollar figures yet.
    ['google/gemini-4-carbon', { input: 4, output: 20, cacheRead: 0.2 }],
    ['google/gemini-4-neon', { input: 3, output: 15, cacheRead: 0.15 }],
    ['google/gemini-helium', { input: 1.5, output: 7.5, cacheRead: 0.075 }],
    ['google/gemini-4-hydrogen', { input: 1.5, output: 7.5, cacheRead: 0.075 }],
    // These two double on 2027-01-01: see ANNOUNCED below.
    ['google/gemini-3.8-flash', { input: 0.75, output: 3.75, cacheRead: 0.075 }],
    ['google/gemini-3.6-flash', { input: 0.75, output: 3.75, cacheRead: 0.075 }],
    ['google/gemini-3.5-flash-lite', { input: 0.3, output: 2.5, cacheRead: 0.03 }],
    // Google shuts this one down on 2027-05-07.
    ['google/gemini-3.1-flash-lite', { input: 0.25, output: 1.5, cacheRead: 0.025 }],
    // The only model on that page with a second tier, for "prompts > 200k tokens".
    ['google/gemini-3.1-pro-preview', { input: 2, output: 12, cacheRead: 0.2, longContext: { aboveInputTokens: 200_000, input: 4, output: 18, cacheRead: 0.4 } }],
    ['google/gemini-3.1-pro-preview-customtools', {
        input: 2, output: 12, cacheRead: 0.2, longContext: { aboveInputTokens: 200_000, input: 4, output: 18, cacheRead: 0.4 }
    }],
    ['google/gemini-3-flash-preview', { input: 0.5, output: 3, cacheRead: 0.05 }],
    ['google/gemini-2.5-flash-lite', { input: 0.1, output: 0.4, cacheRead: 0.01 }]
]);

/** A price change that a provider's pricing page already announces for a later date. */
interface AnnouncedPrice {
    id: string;
    /** The first day of the new price, 'YYYY-MM-DD'. It applies from the start of that day in UTC. */
    from: string;
    /** Replaces the model's whole price. */
    price: ModelPrice;
}

/**
 * Oldest first: when several changes of one model are due, the last one wins. Once a date has passed, move
 * the price into the table above and drop the entry here.
 */
const ANNOUNCED: AnnouncedPrice[] = [
    // Google, same page and date as above: "$0.75 through December 31, 2026. $1.50 starting January 1, 2027", and
    // likewise $3.75 to $7.50 for output and $0.075 to $0.15 for caching.
    { id: 'google/gemini-3.8-flash', from: '2027-01-01', price: { input: 1.5, output: 7.5, cacheRead: 0.15 } },
    { id: 'google/gemini-3.6-flash', from: '2027-01-01', price: { input: 1.5, output: 7.5, cacheRead: 0.15 } }
];

// `builtinPrice` hands out these very objects, so nobody may change one for everybody else.
for (const entry of [...PRICES.values(), ...ANNOUNCED.map(change => change.price)]) {
    Object.freeze(entry.longContext);
    Object.freeze(entry);
}

/** A dated snapshot (`-20261001`, `-2026-10-01`) or a `-latest` alias costs what the model it names costs. */
const SNAPSHOT_SUFFIX = /-(?:latest|\d{8}|\d{4}-\d{2}-\d{2})$/;

/**
 * Price for a first-party model id as Theia registers it, e.g. 'anthropic/claude-haiku-5-5'. `undefined` when
 * unknown. That includes everything under `openrouter/`: OpenRouter's prices come from its own API.
 *
 * Matching ignores case and a snapshot suffix and is otherwise exact, so `claude-opus-5-5` is never taken for
 * `claude-opus-5`, and a variant that is not in the table (`-fast`, `-tts`…) has no price rather than a wrong one.
 *
 * `on` is the day the request was made. It only matters for the few models with an announced price change.
 */
export function builtinPrice(modelId: string, on: Date = new Date()): ModelPrice | undefined {
    const id = modelId.trim().toLowerCase();
    const key = PRICES.has(id) ? id : id.replace(SNAPSHOT_SUFFIX, '');
    let price = PRICES.get(key);
    for (const change of ANNOUNCED) {
        // An invalid date compares as false and so keeps the price of `PRICES_CHECKED_ON`.
        if (change.id === key && on.getTime() >= Date.parse(change.from)) {
            price = change.price;
        }
    }
    return price;
}

/** The ids `builtinPrice` knows, in the form Theia registers them. */
export function builtinPriceIds(): string[] {
    return [...PRICES.keys()];
}
