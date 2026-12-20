/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import type { OpenRouterModel } from './openrouter-models.js';

/**
 * The AI providers Locker manages API keys for.
 *
 * Anthropic, OpenAI and Google are talked to by Theia AI's own provider packages; Locker only supplies the
 * key. OpenRouter is reached through Theia AI's OpenAI-compatible client pointed at OpenRouter's endpoint.
 */
export type LockerProviderId = 'anthropic' | 'openrouter' | 'openai' | 'google';

export interface LockerProviderInfo {
    readonly id: LockerProviderId;
    readonly label: string;
    /** One line that tells a newcomer what this provider gives them. */
    readonly blurb: string;
    /** The page where the user creates a key. */
    readonly keyUrl: string;
    /** What a key from this provider usually starts with. Only used for a gentle "is this the right key?" hint. */
    readonly keyPrefix?: string;
    /** The provider id Theia AI's model discovery uses, for the providers that have one. */
    readonly discoveryId?: string;
    /** Theia AI's own setting for this key. It is plain text in the settings file, so Locker moves it to the keychain. */
    readonly plainTextPreference?: string;
    /** The environment variable Theia AI reads a key for this provider from, worded for the user. */
    readonly environmentVariable?: string;
    /** Theia AI's setting that records that the user allowed the key from the environment to be used. */
    readonly allowEnvironmentPreference?: string;
}

export const LOCKER_PROVIDERS: readonly LockerProviderInfo[] = [
    {
        id: 'anthropic',
        label: 'Anthropic',
        blurb: 'Claude models, straight from Anthropic.',
        keyUrl: 'https://platform.claude.com/settings/keys',
        keyPrefix: 'sk-ant-',
        discoveryId: 'anthropic',
        plainTextPreference: 'ai-features.anthropic.AnthropicApiKey',
        environmentVariable: 'ANTHROPIC_API_KEY',
        allowEnvironmentPreference: 'ai-features.anthropic.allowEnvironmentApiKey'
    },
    {
        id: 'openrouter',
        label: 'OpenRouter',
        blurb: 'One key for GPT, Gemini, Claude, Llama and hundreds more, including some free models.',
        keyUrl: 'https://openrouter.ai/settings/keys',
        keyPrefix: 'sk-or-'
    },
    {
        id: 'openai',
        label: 'OpenAI',
        blurb: 'GPT models, straight from OpenAI.',
        keyUrl: 'https://platform.openai.com/api-keys',
        keyPrefix: 'sk-',
        discoveryId: 'openAiOfficial',
        plainTextPreference: 'ai-features.openAiOfficial.openAiApiKey',
        environmentVariable: 'OPENAI_API_KEY',
        allowEnvironmentPreference: 'ai-features.openAiOfficial.allowEnvironmentApiKey'
    },
    {
        id: 'google',
        label: 'Google Gemini',
        blurb: 'Gemini models, straight from Google.',
        keyUrl: 'https://aistudio.google.com/apikey',
        discoveryId: 'google',
        plainTextPreference: 'ai-features.google.apiKey',
        environmentVariable: 'GOOGLE_API_KEY or GEMINI_API_KEY',
        allowEnvironmentPreference: 'ai-features.google.allowEnvironmentApiKey'
    }
];

export function getLockerProvider(id: LockerProviderId): LockerProviderInfo {
    const provider = LOCKER_PROVIDERS.find(candidate => candidate.id === id);
    if (!provider) {
        throw new Error(`Unknown provider: ${id}`);
    }
    return provider;
}

/** What the UI may know about a stored key. It never gets the key itself back. */
export interface LockerKeyInfo {
    readonly provider: LockerProviderId;
    readonly stored: boolean;
    /** The last four characters, so the user can tell which of their keys this is. */
    readonly hint?: string;
}

export interface LockerKeyTestResult {
    readonly ok: boolean;
    /** A sentence for the user. Never contains the key. */
    readonly message: string;
}

export interface LockerKeychainStatus {
    /**
     * `true` when keys go to the operating system's keychain (Secret Service / GNOME Keyring, macOS Keychain,
     * Windows Credential Manager). `false` when no keychain could be reached and keys only live in memory
     * until Locker is closed.
     */
    readonly persistent: boolean;
}

/** How an OpenRouter model is registered with Theia AI: `openrouter/` followed by OpenRouter's own id. */
export const OPENROUTER_MODEL_PREFIX = 'openrouter/';

/** User setting with the ids of the OpenRouter models to offer in the model picker. Not a secret. */
export const OPENROUTER_MODELS_PREFERENCE = 'locker.providers.openrouter.models';

/**
 * What starts Claude Code, Anthropic's own command-line tool. Locker never signs in with a Claude subscription
 * itself; it can only open a terminal for the tool that does.
 */
export const CLAUDE_CODE_COMMAND = 'claude';

export const LOCKER_PROVIDER_SERVICE_PATH = '/services/locker/providers';

export const LockerProviderService = Symbol('LockerProviderService');

/**
 * Backend service that owns the API keys.
 *
 * Keys are written to the keychain and handed to the model clients inside the backend. The frontend sends a
 * key once, when the user types it, and can never read one back.
 */
export interface LockerProviderService {
    keychainStatus(): Promise<LockerKeychainStatus>;

    listKeys(): Promise<LockerKeyInfo[]>;

    /** Stores the key and starts using it. Rejects when the key is obviously not a key (empty, has spaces…). */
    setKey(provider: LockerProviderId, key: string): Promise<LockerKeyInfo>;

    /** Forgets the key and stops using it. */
    deleteKey(provider: LockerProviderId): Promise<void>;

    /**
     * Hands the stored key to the provider's model client. Resolves to `false` when no key is stored, in
     * which case the client is left alone.
     */
    applyKey(provider: LockerProviderId): Promise<boolean>;

    /**
     * Asks the provider whether the key in use works: the stored one, or else the one its client already has
     * from the environment or the settings file. Costs nothing: it only lists models or reads key info.
     */
    testKey(provider: LockerProviderId): Promise<LockerKeyTestResult>;

    /** The models OpenRouter currently offers. Works without a key. */
    listOpenRouterModels(): Promise<OpenRouterModel[]>;

    /**
     * Makes exactly these OpenRouter models available in the model picker (and removes any others registered
     * earlier). Resolves to the language model ids that are now registered; empty when no key is stored.
     */
    setOpenRouterModels(modelIds: string[]): Promise<string[]>;

    /**
     * Where Claude Code is installed: the full path of the `claude` program on the `PATH` of Locker's backend,
     * or `undefined` when it is not there. It only looks; the program is not started.
     */
    findClaudeCode(): Promise<string | undefined>;
}
