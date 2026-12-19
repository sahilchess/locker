/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/** One entry of OpenRouter's model list, reduced to what Locker shows and decides on. */
export interface OpenRouterModel {
    /** OpenRouter's id, e.g. `anthropic/claude-sonnet-5.5` or `z-ai/glm-5.3:free`. */
    readonly id: string;
    readonly name: string;
    /** Release time in milliseconds since the epoch. */
    readonly created?: number;
    readonly contextLength?: number;
    /** US dollars per million input tokens. `undefined` when the price depends on where the request is routed. */
    readonly inputPrice?: number;
    /** US dollars per million output tokens. */
    readonly outputPrice?: number;
    /** Whether the model can call tools. The agent needs this to read and edit files. */
    readonly supportsTools: boolean;
    /** Whether the model answers with plain text only (no images or audio). */
    readonly textOnly: boolean;
}

/** Parses the body of `GET https://openrouter.ai/api/v1/models`. Entries it cannot read are skipped. */
export function parseOpenRouterModels(body: unknown): OpenRouterModel[] {
    const data = isRecord(body) && Array.isArray(body.data) ? body.data : [];
    const models: OpenRouterModel[] = [];
    for (const entry of data) {
        if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id) {
            continue;
        }
        const pricing = isRecord(entry.pricing) ? entry.pricing : {};
        const architecture = isRecord(entry.architecture) ? entry.architecture : {};
        const outputs = Array.isArray(architecture.output_modalities) ? architecture.output_modalities : ['text'];
        const parameters = Array.isArray(entry.supported_parameters) ? entry.supported_parameters : [];
        models.push({
            id: entry.id,
            name: typeof entry.name === 'string' && entry.name ? entry.name : entry.id,
            created: typeof entry.created === 'number' ? entry.created * 1000 : undefined,
            contextLength: typeof entry.context_length === 'number' ? entry.context_length : undefined,
            inputPrice: pricePerMillion(pricing.prompt),
            outputPrice: pricePerMillion(pricing.completion),
            supportsTools: parameters.includes('tools'),
            textOnly: outputs.length === 1 && outputs[0] === 'text'
        });
    }
    return models;
}

/** OpenRouter gives prices per token as strings, and a negative number for routers whose price varies. */
function pricePerMillion(value: unknown): number | undefined {
    const perToken = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
    if (!Number.isFinite(perToken) || perToken < 0) {
        return undefined;
    }
    // Rounded so that 0.000002 * 1e6 reads as 2 and not 1.9999999999999998.
    return Math.round(perToken * 1e6 * 1e4) / 1e4;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && !!value && !Array.isArray(value);
}

export function isFreeModel(model: OpenRouterModel): boolean {
    return model.inputPrice === 0 && model.outputPrice === 0;
}

/**
 * Whether the model is a plain chat model the agent can use: it calls tools, answers in text, has a known
 * price, and is the standard variant rather than a batch, alias or router entry.
 */
export function isAgentCandidate(model: OpenRouterModel): boolean {
    if (!model.supportsTools || !model.textOnly || model.inputPrice === undefined || model.outputPrice === undefined) {
        return false;
    }
    if (model.id.startsWith('~') || model.id.startsWith('openrouter/')) {
        return false;
    }
    const variant = model.id.includes(':') ? model.id.slice(model.id.indexOf(':') + 1) : undefined;
    return variant === undefined || variant === 'free';
}

const BALANCED_VENDORS = ['anthropic', 'openai', 'google'];
const BUDGET_VENDORS = ['anthropic', 'deepseek'];
/** Dollars per million input tokens. Above this a model is too expensive to suggest to someone starting out. */
const BALANCED_MAX_INPUT_PRICE = 5;
const BUDGET_MAX_INPUT_PRICE = 0.5;
const SUGGESTED_FREE_MODELS = 2;
/** Small-context free models struggle with an agent's long prompts. */
const FREE_MIN_CONTEXT = 200_000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Picks a short starter set from whatever OpenRouter offers right now, so that Locker never ships a
 * hard-coded list of model names that goes stale: the newest mid-priced model of each big vendor, a couple
 * of cheap ones, and a couple of free ones. The order is the order of preference; the first entry is what
 * Locker uses as the default model when the user has nothing else.
 */
export function suggestOpenRouterModels(models: readonly OpenRouterModel[]): string[] {
    const candidates = models.filter(isAgentCandidate);
    // Variants of one model ("-pro", dated snapshots…) are listed within seconds of each other. Comparing
    // whole days and then the id length makes the plain model win over its same-day variants.
    const releaseDay = (model: OpenRouterModel): number => Math.floor((model.created ?? 0) / MS_PER_DAY);
    const newestFirst = (a: OpenRouterModel, b: OpenRouterModel): number =>
        releaseDay(b) - releaseDay(a) || a.id.length - b.id.length || a.id.localeCompare(b.id);
    const vendorOf = (model: OpenRouterModel): string => model.id.slice(0, model.id.indexOf('/'));
    const newest = (vendor: string, accept: (price: number) => boolean): OpenRouterModel | undefined => candidates
        .filter(model => vendorOf(model) === vendor && !isFreeModel(model) && accept(model.inputPrice!))
        .sort(newestFirst)[0];

    const picked: string[] = [];
    const add = (model: OpenRouterModel | undefined): void => {
        if (model && !picked.includes(model.id)) {
            picked.push(model.id);
        }
    };
    for (const vendor of BALANCED_VENDORS) {
        add(newest(vendor, price => price > BUDGET_MAX_INPUT_PRICE && price <= BALANCED_MAX_INPUT_PRICE));
    }
    for (const vendor of BUDGET_VENDORS) {
        add(newest(vendor, price => price <= BUDGET_MAX_INPUT_PRICE));
    }
    candidates
        .filter(model => isFreeModel(model) && (model.contextLength ?? 0) >= FREE_MIN_CONTEXT)
        .sort(newestFirst)
        .slice(0, SUGGESTED_FREE_MODELS)
        .forEach(add);
    return picked;
}

/** Case-insensitive search over id and name; every word of the query has to match. */
export function searchOpenRouterModels(models: readonly OpenRouterModel[], query: string): OpenRouterModel[] {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
        return [...models];
    }
    return models.filter(model => {
        const haystack = `${model.id} ${model.name}`.toLowerCase();
        return words.every(word => haystack.includes(word));
    });
}

/** "$2 in / $10 out per 1M tokens", "free", or "price varies". */
export function describeOpenRouterPrice(model: OpenRouterModel): string {
    if (model.inputPrice === undefined || model.outputPrice === undefined) {
        return 'price varies';
    }
    if (isFreeModel(model)) {
        return 'free';
    }
    return `$${formatPrice(model.inputPrice)} in / $${formatPrice(model.outputPrice)} out per 1M tokens`;
}

function formatPrice(price: number): string {
    return price >= 1 ? String(Math.round(price * 100) / 100) : String(Math.round(price * 1000) / 1000);
}
