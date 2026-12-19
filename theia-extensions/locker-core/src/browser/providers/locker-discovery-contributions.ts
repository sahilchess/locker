/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { AnthropicFrontendApplicationContribution } from '@theia/ai-anthropic/lib/browser/anthropic-frontend-application-contribution';
import { ModelDiscoveryMessages } from '@theia/ai-core/lib/browser';
import { GoogleFrontendApplicationContribution } from '@theia/ai-google/lib/browser/google-frontend-application-contribution';
import { OpenAiFrontendApplicationContribution } from '@theia/ai-openai/lib/browser/openai-frontend-application-contribution';
import { inject, injectable } from '@theia/core/shared/inversify';
import { LOCKER_NAME } from '../../common/locker.js';
import { getLockerProvider, LockerProviderId, LockerProviderService } from '../../common/provider-protocol.js';

/**
 * Theia AI's provider contributions read their API key from a plain-text setting. These subclasses make
 * them use the key from the keychain instead: every time a provider is about to look for models, the
 * stored key is handed to its client first. When no key is stored, nothing changes and Theia AI's own
 * behaviour (setting, or environment variable after asking) applies.
 */

/** How long a look for models waits for the keychain before it goes on without the stored key. */
const KEYCHAIN_PATIENCE_MS = 8000;

/**
 * Hands the stored key to the provider's client. A locked keychain only answers once the user has unlocked
 * it; the look for models then goes on without the stored key, and `retry` runs when the key arrives after all.
 */
async function useStoredKey(service: LockerProviderService, provider: LockerProviderId, retry: () => void): Promise<void> {
    const report = (error: unknown): void => console.error(`${LOCKER_NAME}: could not read the ${provider} key from the keychain.`, error);
    const applied = service.applyKey(provider);
    let late = false;
    const timeout = new Promise<void>(resolve => setTimeout(() => { late = true; resolve(); }, KEYCHAIN_PATIENCE_MS));
    await Promise.race([applied.then(() => undefined, report), timeout]);
    if (late) {
        // A failure was already reported above.
        applied.then(found => { if (found) { retry(); } }, () => undefined);
    }
}

function lockerMessages(base: ModelDiscoveryMessages, provider: LockerProviderId): ModelDiscoveryMessages {
    const { label, environmentVariable } = getLockerProvider(provider);
    const variable = environmentVariable ?? 'an environment variable';
    return {
        noCredentials: `No key for ${label} yet. Add one under Providers & keys.`,
        consentRequired: `A key for ${label} was found in your environment (${variable}). Confirm that ${LOCKER_NAME} may use it.`,
        consentPrompt: `${LOCKER_NAME} found a key for ${label} in your environment (${variable}). Use it for ${label} models?`,
        useEnvironmentKey: base.useEnvironmentKey,
        overridden: base.overridden,
        cached: error => base.cached(error)
    };
}

@injectable()
export class LockerAnthropicContribution extends AnthropicFrontendApplicationContribution {

    @inject(LockerProviderService)
    protected readonly lockerProviders: LockerProviderService;

    protected override get discoveryMessages(): ModelDiscoveryMessages {
        return lockerMessages(super.discoveryMessages, 'anthropic');
    }

    protected override async runDiscovery(): Promise<void> {
        await useStoredKey(this.lockerProviders, 'anthropic', () => { this.runDiscovery(); });
        return super.runDiscovery();
    }
}

@injectable()
export class LockerOpenAiContribution extends OpenAiFrontendApplicationContribution {

    @inject(LockerProviderService)
    protected readonly lockerProviders: LockerProviderService;

    protected override get discoveryMessages(): ModelDiscoveryMessages {
        return lockerMessages(super.discoveryMessages, 'openai');
    }

    protected override async runDiscovery(): Promise<void> {
        await useStoredKey(this.lockerProviders, 'openai', () => { this.runDiscovery(); });
        return super.runDiscovery();
    }
}

@injectable()
export class LockerGoogleContribution extends GoogleFrontendApplicationContribution {

    @inject(LockerProviderService)
    protected readonly lockerProviders: LockerProviderService;

    protected override get discoveryMessages(): ModelDiscoveryMessages {
        return lockerMessages(super.discoveryMessages, 'google');
    }

    protected override async runDiscovery(): Promise<void> {
        await useStoredKey(this.lockerProviders, 'google', () => { this.runDiscovery(); });
        return super.runDiscovery();
    }
}
