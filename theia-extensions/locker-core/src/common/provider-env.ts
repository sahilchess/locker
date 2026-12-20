/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

/** Setting: let commands run by the agent see the AI provider keys in the environment. Off by default. */
export const COMMANDS_SEE_PROVIDER_KEYS_PREFERENCE = 'locker.agent.commandsSeeProviderKeys';

/**
 * Environment variables that hold AI provider credentials. Locker is started from a shell that may have
 * some of these set, and a command the agent runs inherits them. Printing one would put the key into the
 * chat, which is sent to the model and saved on disk, so commands run by the agent do not get them.
 */
export const PROVIDER_KEY_VARIABLES: readonly string[] = [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'OPENAI_API_KEY',
    'AZURE_OPENAI_API_KEY',
    'GOOGLE_API_KEY',
    'GEMINI_API_KEY',
    'GOOGLE_GENERATIVE_AI_API_KEY',
    'OPENROUTER_API_KEY',
    'MISTRAL_API_KEY',
    'GROQ_API_KEY',
    'DEEPSEEK_API_KEY',
    'XAI_API_KEY',
    'TOGETHER_API_KEY',
    'FIREWORKS_API_KEY',
    'COHERE_API_KEY',
    'PERPLEXITY_API_KEY',
    'HF_TOKEN',
    'HUGGING_FACE_HUB_TOKEN',
    'AWS_BEARER_TOKEN_BEDROCK'
];

/**
 * Rewrites a command for a POSIX shell so that it runs without the provider keys. The command itself is
 * kept as written, on its own lines, so its exit code and output are unchanged.
 */
export function withoutProviderKeys(command: string): string {
    return `unset ${PROVIDER_KEY_VARIABLES.join(' ')}\n${command}`;
}

/**
 * A copy of an environment without the provider keys, for processes that are started directly instead of
 * through a shell. Names are compared without regard to case, the way Windows treats them.
 */
export function environmentWithoutProviderKeys<T extends Record<string, string | undefined>>(env: T): T {
    const hidden = new Set(PROVIDER_KEY_VARIABLES);
    const copy: Record<string, string | undefined> = {};
    for (const [name, value] of Object.entries(env)) {
        if (!hidden.has(name.toUpperCase())) {
            copy[name] = value;
        }
    }
    return copy as T;
}
