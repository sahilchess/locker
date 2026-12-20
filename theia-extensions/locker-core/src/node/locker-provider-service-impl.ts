/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { AnthropicLanguageModelsManager } from '@theia/ai-anthropic/lib/common';
import { ModelDiscoveryResult } from '@theia/ai-core';
import { GoogleLanguageModelsManager } from '@theia/ai-google/lib/common';
import { OpenAiLanguageModelsManager, OpenAiModelDescription } from '@theia/ai-openai/lib/common';
import { ILogger } from '@theia/core';
import { KeyStoreService } from '@theia/core/lib/common/key-store';
import { InMemoryCredentialsProvider } from '@theia/core/lib/node/key-store-server';
import { inject, injectable, named, optional } from '@theia/core/shared/inversify';
import * as fs from 'node:fs/promises';
import { LOCKER_NAME, LOCKER_REPO_URL } from '../common/locker.js';
import { OpenRouterModel, parseOpenRouterModels } from '../common/openrouter-models.js';
import { findProgramOnPath } from '../common/program-on-path.js';
import { explainProviderError, redactSecret, validateKeyShape } from '../common/provider-errors.js';
import {
    CLAUDE_CODE_COMMAND, getLockerProvider, LockerKeychainStatus, LockerKeyInfo, LockerKeyTestResult, LockerProviderId, LockerProviderService,
    LOCKER_PROVIDERS, OPENROUTER_MODEL_PREFIX
} from '../common/provider-protocol.js';

/** The name the keys are filed under in the keychain. Each provider is one account of this service. */
export const LOCKER_KEYCHAIN_SERVICE = 'Locker AI provider keys';

export const OPENROUTER_DEFAULT_API_URL = 'https://openrouter.ai/api/v1';

/**
 * Where OpenRouter is reached. `LOCKER_OPENROUTER_API_URL` points Locker at another server that speaks the
 * same protocol, which is how the mock in `test/mocks` is used. The stored key is sent to that server, so the
 * override is only read from the environment, never from a workspace or a settings file.
 */
export function openRouterApiUrl(): string {
    const override = process.env.LOCKER_OPENROUTER_API_URL?.trim();
    if (override && /^https?:\/\/[^\s]+$/.test(override)) {
        return override.replace(/\/+$/, '');
    }
    return OPENROUTER_DEFAULT_API_URL;
}

/** A model client that takes one key and can list its provider's models. */
interface KeyedModelsManager {
    readonly apiKey: string | undefined;
    setApiKey(key: string | undefined): void;
    fetchAvailableModels(): Promise<ModelDiscoveryResult>;
}

const REQUEST_TIMEOUT_MS = 20_000;
const MODEL_LIST_MAX_AGE_MS = 10 * 60 * 1000;
/** OpenRouter rejects nothing above this, but a picker with hundreds of models helps nobody. */
const MAX_OPENROUTER_MODELS = 40;

@injectable()
export class LockerProviderServiceImpl implements LockerProviderService {

    @inject(KeyStoreService)
    protected readonly keyStore: KeyStoreService;

    @inject(AnthropicLanguageModelsManager) @optional()
    protected readonly anthropic: AnthropicLanguageModelsManager | undefined;

    @inject(OpenAiLanguageModelsManager) @optional()
    protected readonly openAi: OpenAiLanguageModelsManager | undefined;

    @inject(GoogleLanguageModelsManager) @optional()
    protected readonly google: GoogleLanguageModelsManager | undefined;

    @inject(ILogger) @named('locker:providers')
    protected readonly logger: ILogger;

    /** The language model ids this window has registered for OpenRouter. */
    protected registeredOpenRouterModels: string[] = [];

    protected openRouterModels: { fetched: number, models: OpenRouterModel[] } | undefined;

    async keychainStatus(): Promise<LockerKeychainStatus> {
        // Any call makes the key store pick its implementation: the OS keychain, or memory when there is none.
        await this.keyStore.keys(LOCKER_KEYCHAIN_SERVICE);
        const implementation = (this.keyStore as unknown as { keytarImplementation?: unknown }).keytarImplementation;
        return { persistent: !(implementation instanceof InMemoryCredentialsProvider) };
    }

    async listKeys(): Promise<LockerKeyInfo[]> {
        return Promise.all(LOCKER_PROVIDERS.map(async provider => this.describeKey(provider.id, await this.readKey(provider.id))));
    }

    async setKey(provider: LockerProviderId, key: string): Promise<LockerKeyInfo> {
        const info = getLockerProvider(provider);
        const trimmed = typeof key === 'string' ? key.trim() : '';
        const problem = validateKeyShape(trimmed);
        if (problem) {
            throw new Error(problem);
        }
        await this.keyStore.setPassword(LOCKER_KEYCHAIN_SERVICE, info.id, trimmed);
        if (await this.readKey(info.id) !== trimmed) {
            throw new Error('The key could not be saved to the keychain.');
        }
        await this.applyKey(info.id);
        this.logger.info(`Stored a new ${info.label} key.`);
        return this.describeKey(info.id, trimmed);
    }

    async deleteKey(provider: LockerProviderId): Promise<void> {
        const info = getLockerProvider(provider);
        await this.keyStore.deletePassword(LOCKER_KEYCHAIN_SERVICE, info.id);
        if (info.id === 'openrouter') {
            await this.setOpenRouterModels([]);
        } else {
            this.managerFor(info.id)?.setApiKey(undefined);
        }
        this.logger.info(`Removed the ${info.label} key.`);
    }

    async applyKey(provider: LockerProviderId): Promise<boolean> {
        const info = getLockerProvider(provider);
        const key = await this.readKey(info.id);
        if (!key) {
            return false;
        }
        // OpenRouter has no client of its own: its key travels with each model that setOpenRouterModels registers.
        this.managerFor(info.id)?.setApiKey(key);
        return true;
    }

    async testKey(provider: LockerProviderId): Promise<LockerKeyTestResult> {
        const info = getLockerProvider(provider);
        const stored = await this.readKey(info.id);
        // Without a saved key, a provider can still be running on a key from the environment or the settings file.
        const key = stored ?? this.managerFor(info.id)?.apiKey;
        if (!key) {
            return { ok: false, message: `No ${info.label} key is saved yet.` };
        }
        try {
            const result = info.id === 'openrouter' ? await this.testOpenRouterKey(key) : await this.testManagedKey(info.id, stored);
            return { ok: result.ok, message: redactSecret(result.message, key) };
        } catch (error) {
            this.logger.warn(`Testing the ${info.label} key failed: ${redactSecret(String(error), key)}`);
            return { ok: false, message: redactSecret(explainProviderError(info.label, error), key) };
        }
    }

    /** @param storedKey the key from the keychain; without one the client is tested with the key it already has. */
    protected async testManagedKey(provider: LockerProviderId, storedKey: string | undefined): Promise<LockerKeyTestResult> {
        const info = getLockerProvider(provider);
        const manager = this.managerFor(provider);
        if (!manager) {
            return { ok: false, message: `${info.label} support is not part of this build of ${LOCKER_NAME}.` };
        }
        if (storedKey) {
            manager.setApiKey(storedKey);
        }
        // Listing models is free and fails with the provider's own error when the key is wrong.
        const result = await manager.fetchAvailableModels();
        if (result.fromCache || result.error) {
            return { ok: false, message: explainProviderError(info.label, result.error ?? 'the model list could not be loaded') };
        }
        const count = result.models.length;
        return { ok: true, message: `The key works. ${count} ${count === 1 ? 'model is' : 'models are'} available.` };
    }

    protected async testOpenRouterKey(key: string): Promise<LockerKeyTestResult> {
        const label = getLockerProvider('openrouter').label;
        const response = await fetch(`${openRouterApiUrl()}/key`, {
            headers: { Authorization: `Bearer ${key}` },
            signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
        });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) {
            return { ok: false, message: explainProviderError(label, errorMessageOf(body) ?? response.statusText, response.status) };
        }
        return { ok: true, message: `The key works.${describeOpenRouterCredit(body)}` };
    }

    async listOpenRouterModels(): Promise<OpenRouterModel[]> {
        const cached = this.openRouterModels;
        if (cached && Date.now() - cached.fetched < MODEL_LIST_MAX_AGE_MS) {
            return cached.models;
        }
        const label = getLockerProvider('openrouter').label;
        let response: Response;
        try {
            response = await fetch(`${openRouterApiUrl()}/models`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
        } catch (error) {
            throw new Error(explainProviderError(label, error));
        }
        if (!response.ok) {
            throw new Error(explainProviderError(label, response.statusText, response.status));
        }
        const models = parseOpenRouterModels(await response.json());
        this.openRouterModels = { fetched: Date.now(), models };
        return models;
    }

    async setOpenRouterModels(modelIds: string[]): Promise<string[]> {
        const manager = this.openAi;
        if (!manager) {
            return [];
        }
        const key = await this.readKey('openrouter');
        const wanted = key ? uniqueModelIds(modelIds).slice(0, MAX_OPENROUTER_MODELS) : [];
        const descriptions = wanted.map(id => this.describeOpenRouterModel(id, key!));
        const registered = descriptions.map(description => description.id);
        const stale = this.registeredOpenRouterModels.filter(id => !registered.includes(id));
        if (stale.length > 0) {
            manager.removeLanguageModels(...stale);
        }
        if (descriptions.length > 0) {
            await manager.createOrUpdateLanguageModels(...descriptions);
        }
        this.registeredOpenRouterModels = registered;
        return registered;
    }

    async findClaudeCode(): Promise<string | undefined> {
        return findProgramOnPath(CLAUDE_CODE_COMMAND, { env: process.env, platform: process.platform, isExecutableFile });
    }

    /** OpenRouter speaks the OpenAI chat completions protocol, so Theia AI's OpenAI client does the talking. */
    protected describeOpenRouterModel(modelId: string, key: string): OpenAiModelDescription {
        return {
            id: OPENROUTER_MODEL_PREFIX + modelId,
            model: modelId,
            url: openRouterApiUrl(),
            apiKey: key,
            apiVersion: undefined,
            maxRetries: 3,
            enableStreaming: true,
            useResponseApi: false,
            // "developer" is OpenAI's own role name; the many models behind OpenRouter expect "system".
            developerMessageSettings: 'system',
            // Not every model behind OpenRouter honours JSON schemas, so never rely on it.
            supportsStructuredOutput: false,
            // Tells OpenRouter which app a request comes from. It identifies Locker, never the user.
            headers: { 'HTTP-Referer': LOCKER_REPO_URL, 'X-Title': LOCKER_NAME }
        };
    }

    protected managerFor(provider: LockerProviderId): KeyedModelsManager | undefined {
        switch (provider) {
            case 'anthropic': return this.anthropic;
            case 'openai': return this.openAi;
            case 'google': return this.google;
            default: return undefined;
        }
    }

    protected async readKey(provider: LockerProviderId): Promise<string | undefined> {
        return await this.keyStore.getPassword(LOCKER_KEYCHAIN_SERVICE, provider) || undefined;
    }

    protected describeKey(provider: LockerProviderId, key: string | undefined): LockerKeyInfo {
        return {
            provider,
            stored: !!key,
            // Four characters identify a key to its owner without giving anything usable away.
            hint: key && key.length >= 16 ? key.slice(-4) : undefined
        };
    }
}

/** Whether a file that this user may run is at the path. On Windows every file passes the "may run" part, so the file ending decides there. */
async function isExecutableFile(path: string): Promise<boolean> {
    try {
        // A folder can be "executable" too, so it has to be a file.
        if (!(await fs.stat(path)).isFile()) {
            return false;
        }
        await fs.access(path, fs.constants.X_OK);
        return true;
    } catch {
        return false;
    }
}

function uniqueModelIds(modelIds: unknown): string[] {
    const ids = Array.isArray(modelIds) ? modelIds : [];
    return [...new Set(ids.filter((id): id is string => typeof id === 'string').map(id => id.trim()).filter(id => /^[\w~.:/-]+$/.test(id)))];
}

function errorMessageOf(body: unknown): string | undefined {
    const error = isRecord(body) ? body.error : undefined;
    if (isRecord(error) && typeof error.message === 'string') {
        return error.message;
    }
    return typeof error === 'string' ? error : undefined;
}

/** Reads the answer of OpenRouter's key endpoint and says how much credit the key has left, when it tells. */
function describeOpenRouterCredit(body: unknown): string {
    const data = isRecord(body) && isRecord(body.data) ? body.data : undefined;
    if (!data) {
        return '';
    }
    if (typeof data.limit_remaining === 'number') {
        return ` About $${data.limit_remaining.toFixed(2)} of its limit is left.`;
    }
    if (data.is_free_tier === true) {
        return ' It is on the free tier, so only free models will answer until credit is added.';
    }
    return '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && !!value && !Array.isArray(value);
}
