/********************************************************************************
 * Copyright (C) 2026 Locker contributors.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License, which is available in the project root.
 *
 * SPDX-License-Identifier: MIT
 ********************************************************************************/

import { AiConfigurationChange, AiConfigurationInspection, AiConfigurationService } from '@theia/ai-core';
import { Event, PreferenceScope, PreferenceService, PreferenceUtils } from '@theia/core';
import { interfaces } from '@theia/core/shared/inversify';
import { JSONValue } from '@theia/core/shared/@lumino/coreutils';
import { ScopedSettingValues, userLevelValue, withoutProjectValues } from './user-settings.js';

/**
 * Theia's AI settings as they are without the project: a settings file inside the project folder is neither
 * read nor written.
 *
 * It is handed to the services that decide whether the agent has to ask first. Theia combines a setting's
 * values from every place it can be set, and a project folder the user trusts is one of those places. So a
 * cloned project, or the agent itself by writing the file, could otherwise allow tools and commands to run
 * without asking.
 */
export class LockerUserOwnedAiSettings implements AiConfigurationService {

    constructor(protected readonly all: AiConfigurationService) { }

    get ready(): Promise<void> {
        return this.all.ready;
    }

    get onDidChange(): Event<AiConfigurationChange> {
        return this.all.onDidChange;
    }

    get<T>(key: string, defaultValue?: T): T | undefined {
        return userLevelValue(this.all.inspect(key) as ScopedSettingValues<T> | undefined) ?? defaultValue;
    }

    /** Whatever place is asked for, the value goes to the user's own settings. */
    set(key: string, value: unknown): Promise<void> {
        return this.all.set(key, value, PreferenceScope.User);
    }

    /**
     * Theia would write to the project's settings file when that file already sets the key. Here the
     * user's "always allow" is kept in their own settings, where it is also read from.
     */
    update(key: string, value: unknown): Promise<void> {
        const isDefault = value === undefined || PreferenceUtils.deepEqual(value as JSONValue, this.all.inspect(key)?.defaultValue);
        return this.all.set(key, isDefault ? undefined : value, PreferenceScope.User);
    }

    inspect<T extends JSONValue>(key: string): AiConfigurationInspection<T> | undefined {
        const inspection = this.all.inspect<T>(key);
        if (!inspection) {
            return undefined;
        }
        const own = withoutProjectValues(inspection);
        const sourceScope = own.sessionValue !== undefined ? PreferenceScope.Session : own.globalValue !== undefined ? PreferenceScope.User : undefined;
        return { ...own, sourceScope, value: own.sessionValue ?? own.globalValue ?? own.defaultValue };
    }
}

/**
 * Makes a Theia service read and write its AI settings without the project. The service itself is left as
 * it is: it is created in a container of its own, in which the settings it asks for are the user-owned ones.
 */
export function createWithUserOwnedSettings<T>(context: interfaces.Context, service: interfaces.Newable<T>): T {
    const container = context.container.createChild();
    container.bind(AiConfigurationService).toConstantValue(new LockerUserOwnedAiSettings(context.container.get<AiConfigurationService>(AiConfigurationService)));
    container.bind(service).toSelf();
    return container.get(service);
}

/** A setting's value from the user's own settings, the command line or the default, never from the project. */
export function readUserOwnedSetting<T extends JSONValue>(preferences: PreferenceService, key: string): T | undefined {
    return userLevelValue(preferences.inspect<T>(key));
}
