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
import {
    describeOpenRouterPrice, isAgentCandidate, isFreeModel, parseOpenRouterModels, searchOpenRouterModels, suggestOpenRouterModels
} from './openrouter-models.js';

/** One entry in the shape OpenRouter's `/api/v1/models` returns. Prices are dollars per token, as strings. */
const DAY = 24 * 60 * 60;

/** `day` is the release day; OpenRouter gives seconds since the epoch. */
function entry(id: string, day: number, prompt: string, completion: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id,
        name: `Name of ${id}`,
        created: Math.round(day * DAY),
        context_length: 1_000_000,
        architecture: { output_modalities: ['text'] },
        pricing: { prompt, completion },
        supported_parameters: ['max_tokens', 'tools'],
        ...extra
    };
}

const BODY = {
    data: [
        entry('anthropic/claude-big', 300, '0.000008', '0.00004'),
        entry('anthropic/claude-mid', 200, '0.000002', '0.00001'),
        entry('anthropic/claude-mid:batch', 200, '0.000001', '0.000005'),
        entry('anthropic/claude-mid-old', 100, '0.000003', '0.000015'),
        entry('anthropic/claude-small', 250, '0.0000001', '0.0000005'),
        entry('openai/gpt-mid-pro', 400 + 30 / DAY, '0.000002', '0.00001'),
        entry('openai/gpt-mid', 400, '0.000002', '0.00001'),
        entry('google/gemini-image', 500, '0.0000015', '0.0000075', { architecture: { output_modalities: ['image', 'text'] } }),
        entry('google/gemini-mid', 450, '0.0000015', '0.0000075'),
        entry('google/gemini-chat-only', 900, '0.0000015', '0.0000075', { supported_parameters: ['max_tokens'] }),
        entry('deepseek/flash', 350, '0.00000003', '0.0000006'),
        entry('openrouter/auto', 999, '-1', '-1'),
        entry('~z-ai/latest:free', 800, '0', '0'),
        entry('z-ai/glm:free', 700, '0', '0'),
        entry('nvidia/tiny:free', 750, '0', '0', { context_length: 32_000 }),
        entry('nvidia/big:free', 600, '0', '0'),
        entry('liquid/old:free', 50, '0', '0'),
        { name: 'no id' },
        'not an object'
    ]
};

const models = parseOpenRouterModels(BODY);

test('parses the entries it can read and skips the rest', () => {
    assert.equal(models.length, 17);
    const mid = models.find(model => model.id === 'anthropic/claude-mid')!;
    assert.deepEqual(mid, {
        id: 'anthropic/claude-mid',
        name: 'Name of anthropic/claude-mid',
        created: 200 * DAY * 1000,
        contextLength: 1_000_000,
        inputPrice: 2,
        outputPrice: 10,
        supportsTools: true,
        textOnly: true
    });
});

test('survives bodies that are not a model list', () => {
    assert.deepEqual(parseOpenRouterModels(undefined), []);
    assert.deepEqual(parseOpenRouterModels({ data: 'nope' }), []);
    assert.deepEqual(parseOpenRouterModels([]), []);
});

test('treats a negative price as unknown and zero as free', () => {
    const auto = models.find(model => model.id === 'openrouter/auto')!;
    assert.equal(auto.inputPrice, undefined);
    assert.equal(describeOpenRouterPrice(auto), 'price varies');
    const free = models.find(model => model.id === 'z-ai/glm:free')!;
    assert.equal(isFreeModel(free), true);
    assert.equal(describeOpenRouterPrice(free), 'free');
    assert.equal(describeOpenRouterPrice(models.find(model => model.id === 'deepseek/flash')!), '$0.03 in / $0.6 out per 1M tokens');
    assert.equal(describeOpenRouterPrice(models.find(model => model.id === 'anthropic/claude-mid')!), '$2 in / $10 out per 1M tokens');
});

test('only plain, tool-calling, text models are agent candidates', () => {
    const candidate = (id: string): boolean => isAgentCandidate(models.find(model => model.id === id)!);
    assert.equal(candidate('anthropic/claude-mid'), true);
    assert.equal(candidate('z-ai/glm:free'), true);
    assert.equal(candidate('anthropic/claude-mid:batch'), false, 'batch variant');
    assert.equal(candidate('google/gemini-image'), false, 'answers with images');
    assert.equal(candidate('google/gemini-chat-only'), false, 'no tool calling');
    assert.equal(candidate('openrouter/auto'), false, 'router');
    assert.equal(candidate('~z-ai/latest:free'), false, 'alias');
});

test('suggests the newest mid-priced model per big vendor, then cheap ones, then free ones', () => {
    assert.deepEqual(suggestOpenRouterModels(models), [
        'anthropic/claude-mid',     // newest Anthropic model between $0.50 and $5; the $8 one is too expensive
        'openai/gpt-mid',           // gpt-mid-pro was listed seconds later the same day: the plain model wins
        'google/gemini-mid',        // the newer Gemini entries answer with images or cannot call tools
        'anthropic/claude-small',
        'deepseek/flash',
        'z-ai/glm:free',            // newest free model with a big context; the alias and the small one are skipped
        'nvidia/big:free'
    ]);
});

test('suggests nothing when nothing fits', () => {
    assert.deepEqual(suggestOpenRouterModels([]), []);
    assert.deepEqual(suggestOpenRouterModels(models.filter(model => model.id === 'openrouter/auto')), []);
});

test('search matches every word against id and name, ignoring case', () => {
    assert.deepEqual(searchOpenRouterModels(models, 'CLAUDE mid').map(model => model.id),
        ['anthropic/claude-mid', 'anthropic/claude-mid:batch', 'anthropic/claude-mid-old']);
    assert.equal(searchOpenRouterModels(models, '   ').length, models.length);
    assert.deepEqual(searchOpenRouterModels(models, 'no-such-model'), []);
});
