// SPDX-License-Identifier: MIT
//
// A tiny stand-in for the OpenRouter API, for testing Locker without a real key or any cost.
//
//   node test/mocks/openrouter-mock.mjs [port] [request-log.jsonl]
//
// Then start Locker with LOCKER_OPENROUTER_API_URL=http://127.0.0.1:<port>/api/v1 and save the key printed
// below under Providers & keys. Any other key is rejected the way OpenRouter rejects a bad one.
//
// It answers the three endpoints Locker uses: GET /models, GET /key and POST /chat/completions (streamed
// and not). A chat request whose last user message contains "list files" gets a tool call when the request
// offers a tool whose name contains "FileList"; the follow-up request with the tool result gets a text answer.
// "write file <path> with <text>" gets a call to Locker's write tool the same way, which is enough to try
// approvals, diffs and the Changes tab without a real model.
// "broken edit <path>" gets an edit call whose arguments cannot be read.
// "fail 401", "fail 402", "fail 404" and "fail 429" get the error OpenRouter answers for a rejected key, an
// empty balance, a model that cannot use tools and a rate limit, to see how the chat explains each of them.
import { createServer } from 'node:http';
import { appendFileSync } from 'node:fs';

const port = Number(process.argv[2] ?? 4010);
const logFile = process.argv[3];
export const GOOD_KEY = 'sk-or-v1-mock-ok-' + '0'.repeat(48);

const DAY = 24 * 60 * 60;
const now = Math.floor(Date.now() / 1000);
const model = (id, name, daysOld, prompt, completion, extra = {}) => ({
    id, name, created: now - daysOld * DAY, context_length: 400000,
    pricing: { prompt: String(prompt / 1e6), completion: String(completion / 1e6) },
    supported_parameters: ['tools', 'tool_choice', 'temperature', 'max_tokens'],
    architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    ...extra
});
const MODELS = [
    model('anthropic/claude-mock-mid', 'Anthropic: Claude Mock Mid', 20, 2, 10),
    model('openai/gpt-mock', 'OpenAI: GPT Mock', 30, 2, 10),
    model('google/gemini-mock', 'Google: Gemini Mock', 40, 1.5, 7.5),
    model('anthropic/claude-mock-small', 'Anthropic: Claude Mock Small', 20, 0.1, 0.5),
    model('deepseek/deepseek-mock', 'DeepSeek: Mock', 15, 0.03, 0.6),
    model('mock/free-one:free', 'Mock: Free One (free)', 5, 0, 0),
    model('mock/no-tools', 'Mock: No Tools', 3, 1, 2, { supported_parameters: ['temperature'] }),
    model('mock/image-maker', 'Mock: Image Maker', 3, 1, 2, { architecture: { input_modalities: ['text'], output_modalities: ['image'] } })
];

const unauthorized = { error: { message: 'User not found.', code: 401 } };

// The wording of the messages is OpenRouter's own; the bodies have its shape: { error: { message, code } }.
const FAILURES = {
    401: unauthorized,
    402: { error: { message: 'Insufficient credits. Add more using https://openrouter.ai/settings/credits', code: 402 } },
    404: { error: { message: 'No endpoints found that support tool use. To learn more about provider routing, visit: https://openrouter.ai/docs/provider-routing', code: 404 } },
    429: { error: { message: 'Rate limit exceeded: free-models-per-min. ', code: 429 } }
};

/** The status asked for by a last user message that is "fail <status>", if the mock knows that failure. */
function requestedFailure(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = messages[messages.length - 1] ?? {};
    const status = last.role === 'user' ? /^fail (\d{3})$/im.exec(textOf(last.content).trim())?.[1] : undefined;
    return status && FAILURES[status] ? Number(status) : undefined;
}

function record(entry) {
    if (logFile) {
        appendFileSync(logFile, JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n');
    }
}

function json(response, status, body) {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
}

function authorized(request) {
    return request.headers.authorization === `Bearer ${GOOD_KEY}`;
}

function textOf(content) {
    if (typeof content === 'string') {
        return content;
    }
    return Array.isArray(content) ? content.map(part => (typeof part?.text === 'string' ? part.text : '')).join('') : '';
}

function plan(body) {
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const last = messages[messages.length - 1] ?? {};
    const tools = Array.isArray(body.tools) ? body.tools : [];
    const listTool = tools.map(tool => tool?.function?.name).find(name => typeof name === 'string' && name.includes('FileList'));
    if (last.role === 'tool') {
        return { text: `The tool answered: ${textOf(last.content).slice(0, 200)}` };
    }
    // The app may add notes of its own after what the user typed (for example about files that changed on
    // disk), so every user message since the last answer is looked at, one per line.
    let firstNew = messages.length;
    while (firstNew > 0 && messages[firstNew - 1].role === 'user') {
        firstNew--;
    }
    const asked = messages.slice(firstNew).map(message => textOf(message.content).trim()).join('\n');
    if (last.role === 'user' && /list files/i.test(asked) && listTool) {
        return { toolCall: { id: 'call_mock_1', name: listTool, args: '{}' } };
    }
    const read = /^read file (\S+)$/im.exec(asked);
    if (last.role === 'user' && read && tools.some(tool => tool?.function?.name === 'getFileContent')) {
        return { toolCall: { id: `call_mock_${Date.now()}`, name: 'getFileContent', args: JSON.stringify({ file: read[1] }) } };
    }
    const write = /^write file (\S+) with (.+)$/im.exec(asked);
    if (last.role === 'user' && write && tools.some(tool => tool?.function?.name === 'locker_writeFile')) {
        const args = JSON.stringify({ path: write[1], content: `${write[2]}\n` });
        return { toolCall: { id: `call_mock_${Date.now()}`, name: 'locker_writeFile', args } };
    }
    // An edit whose list of edits is not JSON, the way small models sometimes send it.
    if (last.role === 'user' && /^broken edit (\S+)$/im.test(asked) && tools.some(tool => tool?.function?.name === 'locker_editFile')) {
        const args = JSON.stringify({ path: /^broken edit (\S+)$/im.exec(asked)[1], edits: '[{"oldText": "a", "newText": ' });
        return { toolCall: { id: `call_mock_${Date.now()}`, name: 'locker_editFile', args } };
    }
    return { text: 'Hello from the mock OpenRouter model. This reply arrives in small pieces so that streaming can be seen working end to end.' };
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function streamCompletion(response, body, planned) {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const base = { id: 'gen-mock-1', object: 'chat.completion.chunk', created: now, model: body.model };
    const send = chunk => response.write(`data: ${JSON.stringify({ ...base, ...chunk })}\n\n`);
    send({ choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });
    if (planned.toolCall) {
        const { id, name, args } = planned.toolCall;
        send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: '' } }] }, finish_reason: null }] });
        await sleep(40);
        send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args } }] }, finish_reason: null }] });
        send({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
    } else {
        for (const piece of planned.text.match(/\S+\s*/g) ?? []) {
            send({ choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] });
            await sleep(60);
        }
        send({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
    }
    send({ choices: [], usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 } });
    response.end('data: [DONE]\n\n');
}

function completion(body, planned) {
    const message = planned.toolCall
        ? { role: 'assistant', content: null, tool_calls: [{ id: planned.toolCall.id, type: 'function', function: { name: planned.toolCall.name, arguments: planned.toolCall.args } }] }
        : { role: 'assistant', content: planned.text };
    return {
        id: 'gen-mock-1', object: 'chat.completion', created: now, model: body.model,
        choices: [{ index: 0, message, finish_reason: planned.toolCall ? 'tool_calls' : 'stop' }],
        usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 }
    };
}

const server = createServer(async (request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    try {
        if (request.method === 'GET' && path === '/api/v1/models') {
            record({ path });
            return json(response, 200, { data: MODELS });
        }
        if (request.method === 'GET' && path === '/api/v1/key') {
            record({ path, authorized: authorized(request) });
            return authorized(request)
                ? json(response, 200, { data: { label: 'mock key', limit: 10, limit_remaining: 7.5, usage: 2.5, is_free_tier: false } })
                : json(response, 401, unauthorized);
        }
        if (request.method === 'POST' && path === '/api/v1/chat/completions') {
            let raw = '';
            for await (const chunk of request) {
                raw += chunk;
            }
            const body = JSON.parse(raw);
            record({
                path, authorized: authorized(request), referer: request.headers['http-referer'], title: request.headers['x-title'],
                model: body.model, stream: body.stream === true,
                roles: (body.messages ?? []).map(message => message.role),
                tools: (body.tools ?? []).map(tool => tool?.function?.name),
                otherFields: Object.keys(body).filter(key => !['model', 'messages', 'tools', 'stream'].includes(key))
            });
            if (!authorized(request)) {
                return json(response, 401, unauthorized);
            }
            const failure = requestedFailure(body);
            if (failure) {
                return json(response, failure, FAILURES[failure]);
            }
            const planned = plan(body);
            return body.stream === true ? await streamCompletion(response, body, planned) : json(response, 200, completion(body, planned));
        }
        record({ path, method: request.method, unknown: true });
        json(response, 404, { error: { message: `Not found: ${request.method} ${path}`, code: 404 } });
    } catch (error) {
        json(response, 400, { error: { message: String(error), code: 400 } });
    }
});

server.listen(port, '127.0.0.1', () => {
    console.log(`mock OpenRouter on http://127.0.0.1:${port}/api/v1`);
    console.log(`key that works: ${GOOD_KEY}`);
});
