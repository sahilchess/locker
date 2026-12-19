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
import { explainProviderError, redactSecret, validateKeyShape } from './provider-errors.js';

test('redacts every occurrence of the key', () => {
    assert.equal(redactSecret('bad key sk-test-123456 (sk-test-123456)', 'sk-test-123456'), 'bad key [key hidden] ([key hidden])');
    assert.equal(redactSecret('nothing to hide', undefined), 'nothing to hide');
    assert.equal(redactSecret('a b c', 'a'), 'a b c', 'never treats a very short string as a secret');
});

test('a rejected key gets the same advice whatever the provider called it', () => {
    const rejected = 'Anthropic did not accept this key. Check that you copied all of it and that it has not been deleted.';
    assert.equal(explainProviderError('Anthropic', new Error('401 {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}')), rejected);
    assert.equal(explainProviderError('Anthropic', 'User not found.', 401), rejected);
    assert.equal(explainProviderError('Anthropic', 'Incorrect API key provided'), rejected);
    assert.equal(explainProviderError('Anthropic', 'API key not valid. Please pass a valid API key.'), rejected);
});

test('rate limits, missing network and other errors are told apart', () => {
    assert.match(explainProviderError('OpenRouter', 'Too Many Requests', 429), /rate limited or out of credit/);
    assert.match(explainProviderError('OpenRouter', new Error('429 rate_limit_error')), /rate limited or out of credit/);
    assert.match(explainProviderError('OpenRouter', new TypeError('fetch failed')), /Could not reach OpenRouter/);
    assert.match(explainProviderError('OpenRouter', new Error('getaddrinfo ENOTFOUND openrouter.ai')), /Could not reach OpenRouter/);
    assert.match(explainProviderError('OpenRouter', new Error('The operation was aborted due to timeout')), /Could not reach OpenRouter/);
    assert.equal(explainProviderError('OpenRouter', 'Internal\n  Server   Error', 500), 'OpenRouter returned an error (HTTP 500): Internal Server Error');
    assert.equal(explainProviderError('OpenRouter', 'something odd'), 'OpenRouter returned an error: something odd');
});

test('a status code wins over the wording of the message', () => {
    assert.equal(explainProviderError('OpenAI', 'rate limit reached', 500), 'OpenAI returned an error (HTTP 500): rate limit reached');
});

test('refuses values that cannot be a key and accepts ones that can', () => {
    assert.match(validateKeyShape('')!, /Paste a key first/);
    assert.match(validateKeyShape('sk-ant with space-1234567890')!, /no spaces/);
    assert.match(validateKeyShape('sk-ant-short')!, /too short/);
    assert.match(validateKeyShape('x'.repeat(600))!, /too long/);
    assert.match(validateKeyShape('sk-ant-ключ-1234567890')!, /plain letters/);
    assert.equal(validateKeyShape('sk-ant-api03-AbCdEf_123456-7890'), undefined);
    assert.equal(validateKeyShape('AIzaSyA1234567890abcdefghij'), undefined);
});
