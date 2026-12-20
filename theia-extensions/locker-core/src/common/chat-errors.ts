/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { redactSecret } from './provider-errors.js';

/** What went wrong with a chat request, as far as the text of the error tells. */
export type ChatErrorKind =
    | 'bad-key'            // key missing, wrong, revoked, or not allowed to use this model
    | 'no-credit'          // out of credit, spend or budget limit reached, payment needed
    | 'rate-limit'         // too many requests or tokens per minute
    | 'overloaded'         // the provider is busy or down (5xx, overloaded)
    | 'no-tool-support'    // this model or route cannot call tools, so the agent cannot work with it
    | 'model-not-found'    // unknown, retired or not-available model
    | 'context-too-long'   // the conversation or a file is too big for the model
    | 'output-limit'       // the reply was cut off because it hit the output token limit
    | 'refusal'            // the model or a safety filter declined
    | 'network'            // offline, DNS, TLS, timeout, connection reset
    | 'cancelled'          // the user stopped it
    | 'unknown';

export interface ChatErrorExplanation {
    kind: ChatErrorKind;
    /** A few words, sentence case, no trailing period. Example: "The API key was not accepted" */
    title: string;
    /** One or two plain sentences saying what happened and what to do next. */
    detail: string;
    /** True when simply sending the message again later is likely to work. */
    retryable: boolean;
    /** True when the fix is on the Providers & keys page (so the UI can offer a button to open it). */
    openProviders: boolean;
}

export interface ChatErrorContext {
    /** Language model id as Theia registers it, e.g. 'anthropic/claude-haiku-5-5' or 'openrouter/openai/gpt-x'. */
    modelId?: string;
}

/** The first part of a Theia model id says who serves the model. */
const PROVIDER_LABELS: ReadonlyMap<string, string> = new Map([
    ['anthropic', 'Anthropic'],
    ['openrouter', 'OpenRouter'],
    ['openai', 'OpenAI'],
    ['google', 'Google']
]);

/** 'Anthropic', 'OpenRouter', 'OpenAI', 'Google' or undefined, from a Theia model id. */
export function providerLabelForModel(modelId: string | undefined): string | undefined {
    if (!modelId) {
        return undefined;
    }
    const id = modelId.trim().toLowerCase();
    const separator = id.indexOf('/');
    return PROVIDER_LABELS.get(separator < 0 ? id : id.slice(0, separator));
}

/** The page with the keys and the model choice, spelled like its own title. */
const PROVIDERS_PAGE = 'Providers & keys';

/** The most of a raw message that is ever passed on to the user. */
const MAX_QUOTED_LENGTH = 300;

function anyOf(...alternatives: string[]): RegExp {
    return new RegExp(alternatives.join('|'), 'i');
}

/** Theia AI's own Anthropic and Gemini clients put one of these in front of what the SDK said. */
const CLIENT_PREFIX = /^(?:(?:Anthropic|Gemini) API request failed|Failed to get response from (?:Anthropic|Gemini) API):\s*/i;

/** What the SDKs of Anthropic and OpenAI write in place of a message when an answer had no body. It is not a reason. */
const NO_BODY = /^(?:status code \(no body\)|\(no status code or body\))$/i;

/** A message that says nothing but "stopped": Theia's own two, the abort error of the SDKs, and Node's AbortError. */
const STOPPED = /^(?:canceled|chat request canceled|request was aborted\.?|(?:the|this) operation was aborted\.?)$/i;

/*
 * What Node's fetch and the SDKs say when no answer arrived at all: their own messages and Node's error names,
 * not any sentence with "timed out" in it. These are only looked for when no server answered, because a
 * provider's own message may mention a timeout or a certificate too.
 */
const NOT_SECURE = /certificate|(?<![a-z])cert(?![a-z])|ssl routines/i;
const TIMED_OUT = /^request timed out|\betimedout\b|und_err_\w*timeout/i;
const DROPPED = /\beconnreset\b|other side closed|^terminated\b/i;
const UNREACHABLE = /fetch failed|^connection error|\b(?:econnrefused|enotfound|eai_again|enetunreach|ehostunreach)\b/i;

/*
 * What the providers say. Every wording below is one that a provider documents, that its SDK or Theia AI
 * contains, or that users have reported, and chat-errors.spec.ts has a message that depends on it. A wording
 * that only repeats what the HTTP status already says is left out, because the status is checked as well.
 */

const OUTPUT_LIMIT = anyOf(
    'exceeded the max token limit',     // Theia AI's Anthropic client, on the stop reason max_tokens
    'finish reason: max_tokens',        // Theia AI's Gemini client
    'length limit was reached'          // OpenAI SDK
);

/** The model cannot be given tools at all. Deliberately not "does not support tool types: x", which is about one tool. */
const NO_TOOLS = anyOf(
    'no endpoints found that support tool use',                             // OpenRouter
    'does not support tools\\b',                                            // Ollama, behind an OpenAI-compatible provider
    '\\b(?:tools|function calling)[\'"`]? is not (?:supported|enabled)'     // OpenAI, Google
);

/** OpenAI: one request that is larger than the whole allowance for a minute. Waiting does not help. */
const TOO_BIG_FOR_RATE_LIMIT = /request too large for .* on tokens per min/i;

const REFUSAL = anyOf(
    'finish reason: (?:safety|recitation|language|blocklist|prohibited_content|spii|image_safety|image_prohibited_content|image_recitation)\\b',   // Theia AI's Gemini client
    'content[-_ ]filter', 'content[-_ ]policy', '\\bflagged\\b', 'request blocked'
);

const CONTEXT_TOO_LONG = anyOf(
    'context_length_exceeded', 'context length',    // OpenAI, OpenRouter
    'context limit', 'prompt is too long',          // Anthropic
    'exceeds the maximum number of tokens'          // Google
);

/** OpenRouter: the requests that are still running have used up what is left. It passes when they finish. */
const CREDIT_IN_USE = /in-flight requests/i;
const SPENDING_LIMIT = /spend(?:ing)?[-_ ]limit|usage[-_ ]limit|budget limit|key limit exceeded|billing_hard_limit/i;
const OUT_OF_CREDIT = /credit balance|insufficient credits|can only afford|credit_balance_exhausted|credits are depleted/i;
const BILLING = /billing_not_active|insufficient_quota|enable billing/i;

/** Google, for a model that the free tier does not include: the quota that was exceeded is zero. */
const NOT_IN_PLAN = /quota exceeded for metric\b.*\blimit: 0\b/i;

const REGION = /country, region, or territory|location is not supported/i;      // OpenAI, Google

const NO_MODEL_READY = /couldn'?t find a (?:matching|ready) language model/i;      // Theia AI, before any request is sent
const MISSING_KEY = anyOf(
    'please provide \\w+_api_key',                              // Theia AI's clients
    "didn't provide an api key",                                // OpenAI
    'no api key', 'no (?:cookie )?auth credentials found',      // OpenRouter
    'unregistered callers'                                      // Google
);
const DEAD_KEY = /api key (?:was reported as leaked|expired)|consumer '[^']*' has been suspended/i;       // Google, OpenRouter
/** Google answers HTTP 400 for a wrong key, and a failed stream of OpenAI's Responses API has no status at all. */
const REJECTED_KEY = /api key not valid|invalid[-_ ]api[-_ ]key/i;
/** The key is real, but something else is in the way. With HTTP 401 these keep the advice from being "paste the key again". */
const NOT_PERMITTED = /insufficient permissions|member of an organization|ip not authorized|must be verified/i;       // OpenAI

const MODEL_BLOCKED_BY_PRIVACY = /no endpoints found matching your data policy/i;      // OpenRouter
const MODEL_NOT_CONNECTED = /non-existent language model/i;                             // Theia AI's own model registry
const MODEL_MISSING = /is not a valid model id|no endpoints found for/i;                // OpenRouter; the others answer HTTP 404

/** OpenRouter's whole message when the company that runs a model failed. The OpenAI SDK drops the details it came with. */
const UPSTREAM = /provider returned error/i;

/*
 * An error that arrives in the middle of a streamed reply comes without an HTTP status, so there the words
 * have to do. They are the providers' own codes and whole sentences, not any text with "server error" in it.
 */
const BUSY = /overloaded/i;
const RATE_LIMIT = /^rate limit exceeded|\brate_limit_exceeded\b/i;
const SERVER_TROUBLE = /"api_error"|\bserver_error\b|^internal server error$|server had an error|provider disconnected/i;

const RATE_LIMIT_DAILY = /per[-_ ]?day/i;

/** The two flags of an explanation. Both are false unless a rule says otherwise. */
const TRY_AGAIN = { retryable: true };
const ON_PROVIDERS_PAGE = { openProviders: true };

function explanation(kind: ChatErrorKind, title: string, detail: string, flags: { retryable?: boolean; openProviders?: boolean } = {}): ChatErrorExplanation {
    return { kind, title, detail, retryable: flags.retryable === true, openProviders: flags.openProviders === true };
}

/**
 * Turns a failed chat request into a few words and one or two sentences a student can act on.
 *
 * `error` is what Theia AI put into the chat: an `Error` whose message is the text of the provider's SDK
 * ("401 {json}", "429 Rate limit reached for x"), of Node's fetch ("fetch failed | getaddrinfo ENOTFOUND host")
 * or of Theia AI itself. A string or any other value is read the same way. The result never repeats raw JSON
 * and never shows anything that looks like a key; only the `unknown` kind quotes the original message, shortened.
 *
 * The checks run from the most specific wording to the most general, so that for example an HTTP 429 that
 * is really a spending limit, or an HTTP 404 that is really "no tool support", is not explained by its
 * status code alone.
 */
export function explainChatError(error: unknown, context?: ChatErrorContext): ChatErrorExplanation {
    const failure = readFailure(error);
    const { status } = failure;
    // A web page instead of an API answer comes from a gateway or a filter on the way. Its words are not the provider's, so only its status counts.
    const fromApi = !failure.page;
    const text = fromApi ? failure.text : '';
    const label = providerLabelForModel(context?.modelId);
    const who = label ?? 'the provider';
    const startWho = label ?? 'The provider';
    const whose = `${who}'s`;
    const at = label ? ` at ${label}` : '';

    if (!failure.answered) {
        if (text.split(' | ').every(part => STOPPED.test(part.trim()))) {
            return explanation('cancelled', 'The reply was stopped',
                'This reply was stopped before it finished. Send your message again when you want a full answer.', TRY_AGAIN);
        }
        const noAnswer = explainNoAnswer(text, who, startWho);
        if (noAnswer) {
            return noAnswer;
        }
    }
    // First of all, because the status of such an answer is the other company's: a 401 here is not about this key.
    if (UPSTREAM.test(text)) {
        if (status === 429) {
            return explanation('rate-limit', 'Too many requests right now',
                `${startWho} passed on a "too many requests" error from the company that runs this model. `
                + `Wait a minute and try again, or pick another model under ${PROVIDERS_PAGE}.`,
                { retryable: true, openProviders: true });
        }
        const down = status !== undefined && status >= 500;
        return explanation(down ? 'overloaded' : 'unknown', 'The model\'s host returned an error',
            `${startWho} passed on an error from the company that runs this model, and the details did not come with it. `
            + `Try again, or pick another model under ${PROVIDERS_PAGE}.`,
            { retryable: down, openProviders: true });
    }
    if (OUTPUT_LIMIT.test(text)) {
        return explanation('output-limit', 'The reply was cut off',
            'The reply reached the limit on how long one answer can be, so it stopped early. Ask the model to continue, or ask for the work in smaller steps.');
    }
    if (NO_TOOLS.test(text)) {
        return explanation('no-tool-support', 'This model cannot use tools',
            `${startWho} says this model cannot call tools, so the agent cannot read or edit your files with it. Pick another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (TOO_BIG_FOR_RATE_LIMIT.test(text)) {
        return explanation('rate-limit', 'Too big for this key\'s rate limit',
            `${startWho} says this one request is more than this key may send per minute, so waiting will not help. Start a new chat or attach fewer files.`);
    }
    if (REFUSAL.test(text)) {
        return explanation('refusal', 'The request was declined',
            `The model or a content filter at ${who} declined this request. Try rewording your message, or start a new chat if it keeps happening.`);
    }
    if (status === 413 || CONTEXT_TOO_LONG.test(text)) {
        return explanation('context-too-long', 'This chat is too big for the model',
            `This chat, with its files and tool results, is larger than ${who} accepts for this model in one request. Start a new chat, or attach fewer or smaller files.`);
    }
    // Money comes before the rate limits: providers also answer HTTP 429 when it has run out.
    if (CREDIT_IN_USE.test(text)) {
        return explanation('no-credit', `Not enough credit${at}`,
            `${startWho} says the requests that are still running use up the credit this account has left. `
            + `Wait for them to finish and try again, or add credit on ${whose} website.`, TRY_AGAIN);
    }
    if (SPENDING_LIMIT.test(text)) {
        return explanation('no-credit', `Spending limit reached${at}`,
            `${startWho} says this key or account has reached its spending limit. `
            + `Raise the limit on ${whose} website or wait for it to reset, or switch to another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (OUT_OF_CREDIT.test(text)) {
        return explanation('no-credit', `Not enough credit${at}`,
            `${startWho} says this account does not have enough credit for this request. Add credit on ${whose} website, or switch to another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (status === 402 || BILLING.test(text)) {
        return explanation('no-credit', `Billing problem${at}`,
            `${startWho} says the plan or billing of this account does not cover this request. `
            + `Check your plan and billing on ${whose} website, or switch to another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (NOT_IN_PLAN.test(text)) {
        return explanation('no-credit', `Not included in your plan${at}`,
            `${startWho} says the plan of this key allows no requests to this model, so waiting will not help. `
            + `Pick another model under ${PROVIDERS_PAGE}, or change the plan on ${whose} website.`,
            ON_PROVIDERS_PAGE);
    }
    // None of the kinds is "this provider does not serve your country", but it can still be said plainly.
    if (REGION.test(text)) {
        return explanation('unknown', 'Not available in your region',
            `${startWho} says it does not offer this service in your country or region. You can connect another provider under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (NO_MODEL_READY.test(text)) {
        return explanation('bad-key', 'No model is ready to use',
            `No connected model was found for this chat. Add an API key or choose a model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (MISSING_KEY.test(text)) {
        return explanation('bad-key', label ? `No API key for ${label}` : 'No API key',
            `${startWho} needs an API key and did not get one. Add your key under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (DEAD_KEY.test(text)) {
        return explanation('bad-key', 'The API key can no longer be used',
            `${startWho} says this key has expired or been switched off. Create a new key on ${whose} website and paste it under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (REJECTED_KEY.test(text) || (status === 401 && fromApi && !NOT_PERMITTED.test(text))) {
        return explanation('bad-key', 'The API key was not accepted',
            `${startWho} did not accept this key. Check that it has not been deleted, then paste the whole key again under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    // "May", because a 403 does not say whether it is about the key, the account or the place the request came from.
    if (NOT_PERMITTED.test(text) || (status === 403 && fromApi)) {
        return explanation('bad-key', `Not allowed by ${who}`,
            `${startWho} did not allow this request, so this key or its account may not have access to this model. `
            + `Check that on ${whose} website, or pick another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (MODEL_BLOCKED_BY_PRIVACY.test(text)) {
        return explanation('model-not-found', 'Your privacy settings block this model',
            `${startWho} says none of the companies that run this model fit the privacy settings of your account. `
            + `Change them on ${whose} website, or pick another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    if (MODEL_NOT_CONNECTED.test(text)) {
        return explanation('model-not-found', 'This model is not connected',
            `Locker has no working connection for this model. Add its key or pick another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    // A bare 404 is not enough: the answer has to be about the model.
    if (MODEL_MISSING.test(text) || (status === 404 && /\bmodel/i.test(text))) {
        return explanation('model-not-found', 'This model is not available',
            `${startWho} could not find this model, or does not offer it to this key. It may have been renamed or retired, so pick another model under ${PROVIDERS_PAGE}.`,
            ON_PROVIDERS_PAGE);
    }
    const overloaded = explanation('overloaded', `${startWho} is busy or having problems`,
        `${startWho} could not handle the request just now. Wait a minute and try again.`, TRY_AGAIN);
    // Where there is a status, it decides. "Overloaded" may come with the status for too many requests, though.
    const noStatus = status === undefined;
    if (BUSY.test(text) && (noStatus || status === 429)) {
        return overloaded;
    }
    if (status === 429 || (noStatus && RATE_LIMIT.test(text))) {
        const wait = statedWait(text);
        if (RATE_LIMIT_DAILY.test(text)) {
            // Google states a wait of seconds even for a limit that counts per day. A wait that short is not passed on.
            const next = wait !== undefined && wait >= 120
                ? ` and asks you to wait ${roughly(wait)}. Until then you can pick another model under ${PROVIDERS_PAGE}.`
                : `. Try again tomorrow, or pick another model under ${PROVIDERS_PAGE}.`;
            return explanation('rate-limit', 'Daily limit reached', `${startWho} says this key has reached its limit for the day${next}`, ON_PROVIDERS_PAGE);
        }
        const advice = wait === undefined ? 'Wait a minute and try again.' : `It asks you to wait ${roughly(wait)} before trying again.`;
        return explanation('rate-limit', 'Too many requests right now', `${startWho} says this key is sending too much too quickly. ${advice}`, TRY_AGAIN);
    }
    if (noStatus ? SERVER_TROUBLE.test(text) : status >= 500 || status === 408) {
        return overloaded;
    }
    const quoted = shorten(redactKeys(failure.message));
    const http = status === undefined ? '' : ` (HTTP ${status})`;
    let detail: string;
    if (failure.page) {
        detail = `A web page came back instead of an answer from ${who}${http}${quoted ? `: ${quoted}` : '.'}`;
    } else if (failure.answered) {
        detail = quoted ? `${startWho} returned an error${http}: ${quoted}` : `${startWho} returned an error${http} and did not say why.`;
    } else {
        detail = quoted ? `The error was: ${quoted}` : 'The request failed and no reason was given.';
    }
    return explanation('unknown', 'Something went wrong', detail);
}

/** For a request that no server answered: what the text says about the connection, if it is about the connection. */
function explainNoAnswer(text: string, who: string, startWho: string): ChatErrorExplanation | undefined {
    if (NOT_SECURE.test(text)) {
        return explanation('network', `No secure connection to ${who}`,
            `A secure connection to ${who} could not be set up. `
            + 'This can happen on school or work networks that filter traffic, or when this computer\'s date and time are wrong.');
    }
    if (TIMED_OUT.test(text)) {
        return explanation('network', `${startWho} took too long to answer`,
            `No answer came back from ${who} in time. Try again, and check your internet connection if it keeps happening.`, TRY_AGAIN);
    }
    if (DROPPED.test(text)) {
        return explanation('network', 'The connection was lost',
            `The connection to ${who} dropped before the reply was complete. Check your internet connection and try again.`, TRY_AGAIN);
    }
    if (UNREACHABLE.test(text)) {
        return explanation('network', `No connection to ${who}`, `Could not reach ${who}. Check your internet connection and try again.`, TRY_AGAIN);
    }
    return undefined;
}

/**
 * What a key looks like: `sk-` keys of Anthropic, OpenRouter and OpenAI (also when partly starred out), `AIza` keys of Google,
 * bearer tokens, and the values of key headers and key parameters in URLs. The last three must be 12 or more characters
 * with a digit among them, so that an ordinary word after "Bearer" or "API key:" is left alone.
 */
const KEY_SHAPES: readonly RegExp[] = [
    /\bsk-[\w*.-]{3,}[\w*]/g,
    /\bAIza[\w-]{8,}/g,
    /\bBearer\s+((?=[\w.~+/=*-]*\d)[\w.~+/=*-]{12,})/gi,
    /\b(?:x-api-key|api[-_ ]?key|authorization)["']?\s*[:=]\s*["']?((?=[\w.~+/*-]*\d)[\w.~+/*-]{12,})/gi,
    /[?&](?:key|api_key|apikey|access_token|token)=((?=[^&\s"']*\d)[^&\s"']{12,})/gi
];

/** Hides everything in a text that looks like an API key or an access token. */
export function redactKeys(text: string): string {
    const secrets = new Set<string>();
    for (const shape of KEY_SHAPES) {
        for (const match of text.matchAll(shape)) {
            secrets.add(match[1] ?? match[0]);
        }
    }
    // Longest first, so that a key is hidden whole even when another find is only a part of it.
    return [...secrets].sort((left, right) => right.length - left.length).reduce((hidden, secret) => redactSecret(hidden, secret), text);
}

/** What could be read out of the thrown value. */
interface Failure {
    /** Everything that came back, as one text, without the prefix of Theia AI's own clients. Used to recognise the problem, never shown as it is. */
    readonly text: string;
    /** The HTTP status, when the text starts with one or its JSON body carries one. */
    readonly status?: number;
    /** True when a status or a body shows that a server answered, rather than the request failing on the way. */
    readonly answered: boolean;
    /** True when the answer starts like markup: a web page, and not the JSON or the plain sentence an API sends. */
    readonly page: boolean;
    /** The part of the text that is meant for people: no status in front, no JSON, no HTML tags. */
    readonly message: string;
}

function readFailure(error: unknown): Failure {
    const text = textOf(error).trim().replace(CLIENT_PREFIX, '');
    // The SDKs of Anthropic and OpenAI start their message with the status: "401 {json}", "429 Rate limit reached for x".
    const leading = /^([45]\d\d)(?:\s+|$)/.exec(text);
    const rest = leading ? text.slice(leading[0].length) : text;
    // An answer that starts like markup is a web page, whatever braces its scripts and styles contain.
    const body = rest.startsWith('<') ? undefined : jsonObjectIn(rest);
    const facts: BodyFacts = { messages: [], others: [] };
    collectFacts(body, facts, 0);
    const status = (leading ? Number(leading[1]) : undefined) ?? facts.status ?? httpStatus((error as { status?: unknown } | undefined)?.status);
    let message = body === undefined ? rest.replace(NO_BODY, '') : facts.messages[0] ?? facts.others.join(', ');
    // Google's SDK passes a page on as the message of a body of its own, so the message is looked at and not the whole answer.
    const page = message.trimStart().startsWith('<');
    if (page) {
        message = message.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
    } else if (body === undefined) {
        message = withoutJson(message);
    }
    return { text, status, page, answered: status !== undefined || body !== undefined, message };
}

/**
 * The message of whatever was thrown, with its causes appended the way Theia AI's extractErrorMessageWithCause
 * appends them ("a | b: CODE"). A cause that the text has already is left out: Theia AI's chat agent puts the
 * joined text into a new error and keeps the original, with its causes, as the cause of that one.
 */
function textOf(error: unknown): string {
    if (typeof error !== 'object') {
        return error === undefined ? '' : String(error);
    }
    const parts: string[] = [];
    let current: unknown = error;
    // The limit keeps a chain of causes that leads back to itself from going on for ever.
    for (let depth = 0; current && depth < 10; depth++) {
        const { message, code, cause } = (typeof current === 'string' ? { message: current } : current) as { message?: unknown; code?: unknown; cause?: unknown };
        // A thrown object that is not an error is most likely the body of an answer. A cause like that says nothing.
        let part = typeof message === 'string' ? message : depth === 0 ? asJson(current) : '';
        // Node names a network error in `code`, and not always in the message as well.
        if (typeof code === 'string' && !part.includes(code)) {
            part = part ? `${part}: ${code}` : code;
        }
        if (part && !parts.join(' | ').includes(part)) {
            parts.push(part);
        }
        current = cause;
    }
    return parts.join(' | ');
}

function asJson(value: unknown): string {
    try {
        return JSON.stringify(value) ?? '';
    } catch {
        return '';
    }
}

/** The JSON object in a text, from its first brace to its last, whatever stands before and after. */
function jsonObjectIn(text: string): object | undefined {
    const start = text.indexOf('{');
    try {
        return start < 0 ? undefined : JSON.parse(text.slice(start, text.lastIndexOf('}') + 1)) as object;
    } catch {
        return undefined;
    }
}

/** What is worth knowing from a provider's JSON body. */
interface BodyFacts {
    /** OpenRouter and Google repeat the HTTP status in the body, as `code`. */
    status?: number;
    /** The values of every `message` field, in the order of the body. */
    messages: string[];
    /** Other short texts as "name: value", for a body without any message. */
    others: string[];
}

function collectFacts(node: unknown, facts: BodyFacts, depth: number): void {
    // No provider nests its body this deep. The limit keeps a body that was built to be endless from using up the stack.
    if (typeof node !== 'object' || !node || depth > 8) {
        return;
    }
    for (const [name, value] of Object.entries(node)) {
        if (name === 'code') {
            facts.status ??= httpStatus(value);
        }
        if (typeof value !== 'string') {
            collectFacts(value, facts, depth + 1);
        } else if (/^\s*\{/.test(value)) {
            // Google answers a failed streaming request with the content type of a stream, so its SDK does not read
            // the body: it passes it on as text, in the message of a body of its own.
            collectFacts(jsonObjectIn(value), facts, depth + 1);
        } else if (name === 'message') {
            facts.messages.push(value);
        } else if (facts.others.length < 6) {
            facts.others.push(`${name}: ${value}`);
        }
    }
}

/** `value` if it is the number of an HTTP error status. A `code` can also be a name, or a number of the provider's own. */
function httpStatus(value: unknown): number | undefined {
    return typeof value === 'number' && value >= 400 && value <= 599 ? value : undefined;
}

/** For a text with JSON in it that could not be read: its message field if there is one, else what stands before the JSON. */
function withoutJson(text: string): string {
    const start = text.search(/[{[]\s*"/);
    if (start < 0) {
        return text;
    }
    const field = /"message"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text);
    return field ? field[1].replace(/\\(.)/g, '$1') : text.slice(0, start);
}

function shorten(text: string): string {
    const oneLine = text.replace(/\s+/g, ' ').trim();
    return oneLine.length > MAX_QUOTED_LENGTH ? `${oneLine.slice(0, MAX_QUOTED_LENGTH - 1).trimEnd()}\u2026` : oneLine;
}

const UNIT_SECONDS: ReadonlyMap<string, number> = new Map([
    ['ms', 0.001], ['millisecond', 0.001], ['milliseconds', 0.001],
    ['s', 1], ['sec', 1], ['secs', 1], ['second', 1], ['seconds', 1],
    ['m', 60], ['min', 60], ['mins', 60], ['minute', 60], ['minutes', 60],
    ['h', 3600], ['hr', 3600], ['hrs', 3600], ['hour', 3600], ['hours', 3600]
]);

/** The seconds to wait, when the provider said how long: "Please retry in 39.5s", "try again in 7m12s". */
function statedWait(text: string): number | undefined {
    const stated = /\b(?:retry|try again) (?:in|after) (?:about )?((?:\d+(?:\.\d+)?\s?[a-z]+\s?)+)/i.exec(text);
    if (!stated) {
        return undefined;
    }
    let seconds = 0;
    for (const [, amount, unit] of stated[1].matchAll(/(\d+(?:\.\d+)?)\s?([a-z]+)/gi)) {
        const unitSeconds = UNIT_SECONDS.get(unit.toLowerCase());
        if (unitSeconds === undefined) {
            return undefined;
        }
        seconds += Number(amount) * unitSeconds;
    }
    return seconds;
}

/** "about 40 seconds" */
function roughly(seconds: number): string {
    if (seconds < 2) {
        return 'a moment';
    }
    if (seconds < 100) {
        return `about ${Math.ceil(seconds)} seconds`;
    }
    if (seconds < 5400) {
        return `about ${Math.ceil(seconds / 60)} minutes`;
    }
    return `about ${Math.ceil(seconds / 3600)} hours`;
}
