/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/** Removes every occurrence of a secret from a text before it is shown or logged. */
export function redactSecret(text: string, secret: string | undefined): string {
    if (!secret || secret.length < 4) {
        return text;
    }
    return text.split(secret).join('[key hidden]');
}

const REJECTED = new RegExp([
    '\\b40[13]\\b', 'authenticat', 'unauthori[sz]ed', 'invalid x-api-key', 'incorrect api key', 'invalid api key', 'api key not valid',
    'api_key_invalid', 'user not found', 'no auth credentials', 'permission'
].join('|'), 'i');
const LIMITED = /\b429\b|rate.?limit|quota|insufficient.+credit|credit balance/i;
const UNREACHABLE = /enotfound|econnrefused|econnreset|etimedout|eai_again|fetch failed|network|connection error|socket hang up|getaddrinfo|timed? ?out|aborted/i;

/**
 * Turns whatever a provider or the network threw into one sentence a student can act on. The raw text is
 * only passed through (shortened) when it is none of the usual problems.
 */
export function explainProviderError(providerLabel: string, error: unknown, status?: number): string {
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
    if (status === 401 || status === 403 || (status === undefined && REJECTED.test(raw))) {
        return `${providerLabel} did not accept this key. Check that you copied all of it and that it has not been deleted.`;
    }
    if (status === 429 || (status === undefined && LIMITED.test(raw))) {
        return `${providerLabel} says this key is rate limited or out of credit right now.`;
    }
    if (status === undefined && UNREACHABLE.test(raw)) {
        return `Could not reach ${providerLabel}. Check your internet connection and try again.`;
    }
    const detail = raw.replace(/\s+/g, ' ').trim().slice(0, 200);
    return status === undefined
        ? `${providerLabel} returned an error: ${detail}`
        : `${providerLabel} returned an error (HTTP ${status}): ${detail}`;
}

/**
 * Checks that a pasted value could be an API key at all, before it is stored. Returns the problem as a
 * sentence, or `undefined` when the value looks fine.
 */
export function validateKeyShape(key: string): string | undefined {
    if (!key) {
        return 'Paste a key first.';
    }
    if (/\s/.test(key)) {
        return 'A key has no spaces or line breaks in it. Copy it again and paste only the key.';
    }
    if (key.length < 16) {
        return 'That is too short to be an API key. Copy the whole key.';
    }
    if (key.length > 512) {
        return 'That is too long to be an API key.';
    }
    if (!/^[\x21-\x7e]+$/.test(key)) {
        return 'A key only contains plain letters, digits and symbols. Copy it again from the provider\'s page.';
    }
    return undefined;
}
