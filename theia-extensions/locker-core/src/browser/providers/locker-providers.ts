/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { LanguageModelAliasRegistry, LanguageModelRegistry } from '@theia/ai-core';
import { ModelDiscoveryStatusService } from '@theia/ai-core/lib/browser';
import { AiConfigurationService } from '@theia/ai-core/lib/common/ai-configuration-service';
import { LANGUAGE_MODEL_ALIASES_PREFERENCE } from '@theia/ai-core/lib/common/ai-core-preferences';
import { Emitter, Event, ILogger, MessageService, PreferenceScope, PreferenceService } from '@theia/core';
import { Deferred } from '@theia/core/lib/common/promise-util';
import { inject, injectable, named } from '@theia/core/shared/inversify';
import { LOCKER_NAME } from '../../common/locker.js';
import { OpenRouterModel, suggestOpenRouterModels } from '../../common/openrouter-models.js';
import {
    getLockerProvider, LockerKeychainStatus, LockerKeyInfo, LockerKeyTestResult, LockerProviderId, LockerProviderInfo,
    LockerProviderService, LOCKER_PROVIDERS, OPENROUTER_MODELS_PREFERENCE, OPENROUTER_MODEL_PREFIX
} from '../../common/provider-protocol.js';

export type LockerProviderActivity = 'saving' | 'testing' | 'removing';

/**
 * Where the key of a provider without a saved key comes from:
 * - `none`: there is no key at all
 * - `environment-found`: an environment variable holds one, and the user has not allowed its use yet
 * - `environment`: the key from the environment is in use
 * - `settings`: the key is in the settings file as plain text (only when there is no keychain to move it to)
 */
export type LockerOtherKeySource = 'none' | 'environment-found' | 'environment' | 'settings';

/** Everything the Providers & keys page shows about one provider. */
export interface LockerProviderState {
    readonly info: LockerProviderInfo;
    readonly key: LockerKeyInfo;
    /** Set while something is in flight for this provider. */
    readonly busy?: LockerProviderActivity;
    /** The outcome of the last test, or of the last failed save. */
    readonly test?: LockerKeyTestResult;
}

export interface LockerModelChoice {
    readonly id: string;
    readonly label: string;
}

export interface LockerSaveResult {
    /** `false` when the value was refused before storing (empty, has spaces, far too short…). */
    readonly stored: boolean;
    readonly test: LockerKeyTestResult;
}

type AliasSelections = Record<string, { selectedModel: string } | undefined>;

/** How long the start of the application waits for the keychain before it goes on without it. */
const KEYCHAIN_PATIENCE_MS = 8000;

function wait(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Frontend side of provider keys: what is stored, saving and testing keys, which OpenRouter models are
 * offered, and which model the agents use by default.
 */
@injectable()
export class LockerProviders {

    @inject(LockerProviderService)
    protected readonly service: LockerProviderService;

    @inject(ModelDiscoveryStatusService)
    protected readonly discovery: ModelDiscoveryStatusService;

    @inject(PreferenceService)
    protected readonly preferences: PreferenceService;

    @inject(AiConfigurationService)
    protected readonly aiConfiguration: AiConfigurationService;

    @inject(LanguageModelRegistry)
    protected readonly languageModels: LanguageModelRegistry;

    @inject(LanguageModelAliasRegistry)
    protected readonly aliases: LanguageModelAliasRegistry;

    @inject(MessageService)
    protected readonly messages: MessageService;

    @inject(ILogger) @named('locker:providers')
    protected readonly logger: ILogger;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    /** Fires whenever anything the page shows may have changed. */
    readonly onDidChange: Event<void> = this.onDidChangeEmitter.event;

    protected readonly statesById = new Map<LockerProviderId, LockerProviderState>(
        LOCKER_PROVIDERS.map(info => [info.id, { info, key: { provider: info.id, stored: false } }])
    );

    protected keychainStatus: LockerKeychainStatus | undefined;
    protected readonly started = new Deferred<void>();
    /** Serializes registrations, so that two quick changes cannot finish in the wrong order. */
    protected registration: Promise<unknown> = Promise.resolve();

    /** Resolves once stored keys are known and the OpenRouter models are registered. */
    get ready(): Promise<void> {
        return this.started.promise;
    }

    /** `undefined` until the backend has answered. */
    get keychain(): LockerKeychainStatus | undefined {
        return this.keychainStatus;
    }

    get states(): LockerProviderState[] {
        return LOCKER_PROVIDERS.map(info => this.statesById.get(info.id)!);
    }

    getState(provider: LockerProviderId): LockerProviderState {
        return this.statesById.get(provider)!;
    }

    /**
     * Called once when the application starts. Never throws, and never waits long: provider trouble must
     * not stop the IDE, and a locked keychain only answers once the user has unlocked it.
     */
    async start(): Promise<void> {
        this.discovery.onDidChange(() => this.onDidChangeEmitter.fire());
        this.aliases.onDidChange(() => this.onDidChangeEmitter.fire());
        this.languageModels.onChange(() => this.onDidChangeEmitter.fire());
        this.preferences.onPreferenceChanged(event => {
            if (event.preferenceName === OPENROUTER_MODELS_PREFERENCE) {
                this.registerOpenRouterModels().catch(error => this.logger.error('Could not register the OpenRouter models.', error));
            }
        });
        try {
            await this.preferences.ready;
            const loaded = this.loadKeys();
            loaded.catch(error => this.logger.error('Could not set up the AI provider keys.', error));
            await Promise.race([loaded.catch(() => undefined), wait(KEYCHAIN_PATIENCE_MS)]);
        } finally {
            this.started.resolve();
            this.onDidChangeEmitter.fire();
        }
    }

    protected async loadKeys(): Promise<void> {
        this.keychainStatus = await this.service.keychainStatus();
        this.onDidChangeEmitter.fire();
        await this.refreshKeys();
        await this.registerOpenRouterModels();
        // Writing to the keychain can make it ask for its password, so this comes last and nothing waits for it.
        await this.movePlainTextKeysToKeychain();
    }

    /**
     * Stores a key, starts using it, and asks the provider whether it works. The key is kept even when the
     * test fails, because a failed test can also mean "no internet right now".
     */
    async saveKey(provider: LockerProviderId, key: string): Promise<LockerSaveResult> {
        const info = getLockerProvider(provider);
        this.update(provider, { busy: 'saving', test: undefined });
        try {
            let stored: LockerKeyInfo;
            try {
                stored = await this.service.setKey(provider, key);
            } catch (error) {
                const refused = { ok: false, message: messageOf(error) };
                this.update(provider, { test: refused });
                return { stored: false, test: refused };
            }
            this.update(provider, { key: stored });
            await this.useKey(info);
            const test = await this.service.testKey(provider);
            this.update(provider, { test });
            if (test.ok) {
                await this.ensureDefaultModel();
            }
            return { stored: true, test };
        } catch (error) {
            const test = { ok: false, message: messageOf(error) };
            this.update(provider, { test });
            return { stored: this.getState(provider).key.stored, test };
        } finally {
            this.update(provider, { busy: undefined });
        }
    }

    async testKey(provider: LockerProviderId): Promise<LockerKeyTestResult> {
        this.update(provider, { busy: 'testing', test: undefined });
        try {
            const test = await this.service.testKey(provider);
            this.update(provider, { test });
            return test;
        } catch (error) {
            const test = { ok: false, message: messageOf(error) };
            this.update(provider, { test });
            return test;
        } finally {
            this.update(provider, { busy: undefined });
        }
    }

    async removeKey(provider: LockerProviderId): Promise<void> {
        const info = getLockerProvider(provider);
        this.update(provider, { busy: 'removing', test: undefined });
        try {
            await this.service.deleteKey(provider);
            this.update(provider, { key: { provider, stored: false } });
            await this.useKey(info);
        } finally {
            this.update(provider, { busy: undefined });
        }
    }

    /** For a provider without a saved key: whether it runs on a key from somewhere else. */
    getOtherKeySource(provider: LockerProviderId): LockerOtherKeySource {
        const { info, key } = this.getState(provider);
        if (key.stored || !info.discoveryId) {
            return 'none';
        }
        const discovery = this.discovery.getStatus(info.discoveryId)?.state;
        if (discovery === 'awaiting-consent') {
            return 'environment-found';
        }
        if (discovery !== 'ready' && discovery !== 'fetching' && discovery !== 'error') {
            return 'none';
        }
        const plainText: unknown = info.plainTextPreference ? this.preferences.get(info.plainTextPreference) : undefined;
        if (typeof plainText === 'string' && plainText.trim()) {
            return 'settings';
        }
        return info.allowEnvironmentPreference && this.preferences.get<boolean>(info.allowEnvironmentPreference, false) ? 'environment' : 'none';
    }

    /** Allows or stops the use of the key found in the environment. Theia AI's provider reacts to the setting. */
    async setEnvironmentKeyAllowed(provider: LockerProviderId, allowed: boolean): Promise<void> {
        const preference = getLockerProvider(provider).allowEnvironmentPreference;
        if (preference) {
            this.update(provider, { test: undefined });
            await this.preferences.set(preference, allowed, PreferenceScope.User);
        }
    }

    /** After a key was stored or removed: make the provider's models appear or disappear. */
    protected async useKey(info: LockerProviderInfo): Promise<void> {
        if (info.discoveryId) {
            await this.discovery.refresh(info.discoveryId);
        } else if (info.id === 'openrouter') {
            if (this.getState('openrouter').key.stored && this.getOpenRouterSelection().length === 0) {
                await this.selectSuggestedOpenRouterModels();
            }
            await this.registerOpenRouterModels();
        }
    }

    // --- OpenRouter models ---------------------------------------------------------------------------

    /** Everything OpenRouter offers right now. Rejects with a readable message when it cannot be loaded. */
    getOpenRouterCatalog(): Promise<OpenRouterModel[]> {
        return this.service.listOpenRouterModels();
    }

    /** OpenRouter model ids the user wants in the model picker, in their order of preference. */
    getOpenRouterSelection(): string[] {
        // The setting can be edited by hand, so it is not trusted to be a list of strings.
        const value: unknown = this.preferences.get<string[]>(OPENROUTER_MODELS_PREFERENCE, []);
        return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && !!id) : [];
    }

    async setOpenRouterSelection(modelIds: string[]): Promise<void> {
        await this.preferences.set(OPENROUTER_MODELS_PREFERENCE, [...new Set(modelIds)], PreferenceScope.User);
        await this.registerOpenRouterModels();
        await this.ensureDefaultModel();
    }

    async selectSuggestedOpenRouterModels(): Promise<string[]> {
        const suggested = suggestOpenRouterModels(await this.getOpenRouterCatalog());
        if (suggested.length > 0) {
            await this.preferences.set(OPENROUTER_MODELS_PREFERENCE, suggested, PreferenceScope.User);
        }
        return suggested;
    }

    protected registerOpenRouterModels(): Promise<void> {
        const run = this.registration.then(async () => {
            await this.service.setOpenRouterModels(this.getOpenRouterSelection());
            this.onDidChangeEmitter.fire();
        });
        this.registration = run.catch(() => undefined);
        return run;
    }

    // --- default model -------------------------------------------------------------------------------

    /** Every model that is connected and usable right now. */
    async getModelChoices(): Promise<LockerModelChoice[]> {
        const models = await this.languageModels.getLanguageModels();
        return models
            .filter(model => model.status.status === 'ready')
            .map(model => ({ id: model.id, label: model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id }))
            .sort((a, b) => a.id.localeCompare(b.id));
    }

    /** The model the user pinned for all agents, or `undefined` when Locker picks automatically. */
    getDefaultModel(): string | undefined {
        const selections = this.aiConfiguration.get<AliasSelections>(LANGUAGE_MODEL_ALIASES_PREFERENCE) ?? {};
        return selections['default/universal']?.selectedModel || undefined;
    }

    /**
     * Pins one model for every kind of task, or goes back to automatic (`undefined`), where each kind of
     * task uses the first connected model from Theia AI's built-in preference order.
     */
    async setDefaultModel(modelId: string | undefined): Promise<void> {
        const selections: AliasSelections = {};
        if (modelId) {
            for (const alias of this.aliases.getAliases()) {
                selections[alias.id] = { selectedModel: modelId };
            }
        }
        await this.aiConfiguration.set(LANGUAGE_MODEL_ALIASES_PREFERENCE, selections, PreferenceScope.User);
        this.onDidChangeEmitter.fire();
    }

    /**
     * Theia AI's automatic choice only knows the model names of the providers it talks to directly. When
     * none of those is connected (typically: the user only has an OpenRouter key), nothing would answer in
     * the chat, so the first chosen OpenRouter model becomes the default.
     */
    protected async ensureDefaultModel(): Promise<void> {
        if (this.getDefaultModel()) {
            return;
        }
        const ready = new Set((await this.getModelChoices()).map(model => model.id));
        const automatic = this.aliases.getAliases().find(alias => alias.id === 'default/universal')?.defaultModelIds ?? [];
        if (automatic.some(id => ready.has(id))) {
            return;
        }
        const fallback = this.getOpenRouterSelection().map(id => OPENROUTER_MODEL_PREFIX + id).find(id => ready.has(id));
        if (fallback) {
            await this.setDefaultModel(fallback);
            this.messages.info(`${LOCKER_NAME} will use ${fallback} for chats. You can change the default model under Providers & keys.`);
        }
    }

    // --- Claude Code ---------------------------------------------------------------------------------

    /** Whether Anthropic's own `claude` command-line tool is installed, as far as Locker's backend can see. Never throws. */
    async isClaudeCodeInstalled(): Promise<boolean> {
        try {
            return !!await this.service.findClaudeCode();
        } catch (error) {
            this.logger.warn(`Could not look for Claude Code: ${messageOf(error)}`);
            return false;
        }
    }

    // --- keys ----------------------------------------------------------------------------------------

    protected async refreshKeys(): Promise<void> {
        for (const key of await this.service.listKeys()) {
            if (this.statesById.has(key.provider)) {
                this.update(key.provider, { key });
            }
        }
    }

    /**
     * Theia AI's own settings pages store keys as plain text in the settings file. A key found there is
     * moved into the keychain. Without a keychain it stays where it is, because moving it to memory would
     * lose it when Locker closes.
     */
    protected async movePlainTextKeysToKeychain(): Promise<void> {
        if (!this.keychainStatus?.persistent) {
            return;
        }
        const moved: string[] = [];
        for (const info of LOCKER_PROVIDERS) {
            const preference = info.plainTextPreference;
            const value = preference ? this.preferences.inspect<string>(preference)?.globalValue : undefined;
            if (!preference || typeof value !== 'string' || !value.trim()) {
                continue;
            }
            try {
                const stored = await this.service.setKey(info.id, value);
                await this.preferences.set(preference, undefined, PreferenceScope.User);
                this.update(info.id, { key: stored });
                moved.push(info.label);
            } catch (error) {
                this.logger.warn(`Could not move the ${info.label} key from the settings file to the keychain: ${messageOf(error)}`);
            }
        }
        if (moved.length > 0) {
            this.messages.info(`${LOCKER_NAME} moved your ${moved.join(' and ')} API key from the settings file into the system keychain.`);
        }
    }

    protected update(provider: LockerProviderId, change: Partial<LockerProviderState>): void {
        this.statesById.set(provider, { ...this.statesById.get(provider)!, ...change });
        this.onDidChangeEmitter.fire();
    }
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
